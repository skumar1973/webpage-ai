import dotenv from 'dotenv';
import axios from 'axios';
import * as cheerio from 'cheerio';
import OpenAI from "openai";

import { ChromaClient } from "chromadb";

dotenv.config();

const openai = new OpenAI();

const chromaClient = new ChromaClient({path: 'http://localhost:8000'});
chromaClient.heartbeat();
const WEB_COLLECTION= 'WEB_COLLECTION_DATA_V1';

async function insertIntoDB({embedding, url, head, body=' '}) {
    // console.log(`insertIntoDB url: ${url}`);
    const collection = await chromaClient.getOrCreateCollection({
        name: WEB_COLLECTION,
    });

    await collection.add({
        ids: [url],
        embeddings: [embedding],
        metadatas: [{url, head, body}]
    });
};

async function scrapeWebpage (url = '') {
    const {data} = await axios.get(url);
    // console.log(data);
    const $ = cheerio.load(data);
    const pageHead = $('head').html();
    const pageBody = $('body').html();
    //console.log({pageHead});
    const internalLinks = new Set();
    const externalLinks = new Set();
    $('a').each((_, el) => {
        const link = $(el).attr('href');
        if (link === '/') return; 
        if (link.startsWith('http') || link.startsWith('https')) {
            externalLinks.add(link);
        } else {
            internalLinks.add(link);
        }
    } );
    // console.log(`internalLinks: [${internalLinks}]`);
    return {head: pageHead, body: pageBody, internalLinks: Array.from(internalLinks), externalLinks: Array.from(externalLinks)};
}

async function generateVectorEmbedding({text}) {
    // console.log(`generateVectorEmbedding text ${text}`);
    const embedding = await openai.embeddings.create({
    model: "text-embedding-3-small",
    input: text,
    encoding_format: "float",
    });
    return embedding.data[0].embedding;
}

async function ingest(url ='') {
    console.log(`ingesting..${url}`);
    const {head, body , internalLinks} = await scrapeWebpage(url);
    // console.log(`head : ${head}`)
    // const headEmbedding = await generateVectorEmbedding({text:head});
    // console.log(`headEmbedding : ${headEmbedding}`);
    // await insertIntoDB({embedding: headEmbedding, url});
    const chunks = chunkText(body, 1000);
    for (const chunk of chunks) {
        const bodyEmbedding = await generateVectorEmbedding({text:chunk});
        await insertIntoDB({embedding: bodyEmbedding, url, head, body:chunk});
    };
// not working due to reccursive link 
/*     for (const link of internalLinks) {
        const _url = `${url}${link}`;
        console.log(`_url :${_url}`)
        await ingest(_url);
    }; */

    console.log(`ingesting success ${url}`);
}

async function chat(question = '') {
    // console.log(`1.${question}`);
    const questionEmbedding = await generateVectorEmbedding({text:question});
    // console.log(`2.${questionEmbedding}`);

    const collection = await chromaClient.getOrCreateCollection({
        name: WEB_COLLECTION,
    });
    // console.log(`3.${collection}`);

    const collectionResult = await collection.query({
        nResults: 1,
        queryEmbeddings: [questionEmbedding],
    }); 
    // console.log(`4.${collectionResult}`);
    const body = collectionResult.metadatas[0].map((e)=>e.body).filter((e) => e.trim() !== '' && !!e);
    const url = collectionResult.metadatas[0].map((e)=>e.url).filter((e) => e.trim() !== '' && !!e);
    // console.log(body);


    const response = await openai.chat.completions.create({ 
        model: 'gpt-4o',
        messages: [ {
            role: 'system', content:'You are an AI support agent to provide support to user by scraping webpages and based on this context from the webpages. '
        },{
            role: 'user',content: `Query: ${question}\n\n URLs: ${url.join(', ')} Context: ${body.join(', ')}` 
        }]
    });
    console.log(`Bot: ${response.choices[0].message.content}`);
}
chat('what is cohort?');

//uncommit to ingest pages for first time
// await ingest('https://www.piyushgarg.dev');
// await ingest('https://www.piyushgarg.dev/cohort');
// await ingest('https://www.piyushgarg.dev/about');

// scrapeWebpage('https://www.piyushgarg.dev').then(console.log);
function chunkText(text, chunkSize) {
    console.log(`chunkText : chunkSize : ${chunkSize}`)
    if (!text || chunkSize <= 0) return [] ;
    const chunks = [];
    const words = text.split(/\s+/); // split text into words (tokens)
    for (let i = 0; i < words.length; i += chunkSize) {
    chunks.push(words.slice(i, i + chunkSize).join(" "));
    }
    return chunks ;
};
