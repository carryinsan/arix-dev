import { ArixDevClient } from '../sdk/arixdev.mjs';

// Set ARIXDEV_API_KEY and ARIXDEV_BASE_URL in your ArixAI server environment.
const client = new ArixDevClient({
  baseUrl: process.env.ARIXDEV_BASE_URL,
  apiKey: process.env.ARIXDEV_API_KEY,
});

const generated = await client.generate('docx-generator', {
  title: 'ArixAI generated report',
  blocks: [
    { type: 'heading', level: 1, text: 'Summary' },
    { type: 'paragraph', text: 'This DOCX was generated through ArixDev.' },
  ],
});

// generated.buffer is a Node Buffer containing the actual .docx bytes.
console.log({ filename: generated.filename, bytes: generated.buffer.length, mimeType: generated.mimeType });
