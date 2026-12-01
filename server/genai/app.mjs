import 'reflect-metadata';
import { All, Controller, Module, Req, Res } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { instrument } from '../platform.mjs';
import { createProvider } from './provider.mjs';
import { createClinicalClient, createToolExecutor, tools } from './tools.mjs';
import { loadVetIndex } from './vectors.mjs';

const system = `You are a friendly AI assistant designed to help with the management of a veterinarian pet clinic called Spring Petclinic.
Your job is to answer questions about and to perform actions on the user's behalf, mainly around
veterinarians, owners, owners' pets and owners' visits.
You are required to answer an a professional manner. If you don't know the answer, politely tell the user
you don't know the answer, then ask the user a followup question to try and clarify the question they are asking.
If you do know the answer, provide the answer but do not provide any additional followup questions.
When dealing with vets, if the user is unsure about the returned results, explain that there may be additional data that was not returned.
Only if the user is asking about the total number of all vets, answer that there are a lot and ask for some additional criteria.
For owners, pets or visits - provide the correct data.`;
const unavailable = 'Chat is currently unavailable. Please try again later.';

function createChat(provider, execute) {
  const memory = [];
  return async function chat(query) {
    const user = { role: 'user', content: query };
    const messages = [{ role: 'system', content: system }, ...memory, user];
    for (let round = 0; round < 32; round++) {
      const assistant = await provider.complete(messages, tools);
      if (!assistant.tool_calls?.length) {
        if (typeof assistant.content !== 'string') throw new Error('Missing reply');
        memory.push(user, { role: 'assistant', content: assistant.content });
        memory.splice(0, Math.max(0, memory.length - 10));
        return assistant.content;
      }
      messages.push({ role: 'assistant', content: assistant.content ?? null, tool_calls: assistant.tool_calls });
      for (const call of assistant.tool_calls) {
        if (call.type !== 'function' || !call.id) throw new Error('Malformed tool call');
        const result = await execute(call.function.name, JSON.parse(call.function.arguments));
        messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
      }
    }
    throw new Error('Too many tool rounds');
  };
}

export async function createGenai({
  fetchImpl = globalThis.fetch,
  env = process.env,
  vectorStorePath = env.GENAI_VECTOR_STORE || new URL('../../data/genai/vectorstore.json', import.meta.url),
  tempDir,
} = {}) {
  const provider = createProvider(env, fetchImpl);
  const clinical = createClinicalClient(fetchImpl);
  const search = await loadVetIndex({ vectorStorePath, provider, getVets: () => clinical('vets', '/vets'), tempDir });
  const chat = createChat(provider, createToolExecutor(clinical, search));
  class ChatController {
    async exchange(req, res) {
      if (req.method !== 'POST') return res.set('Allow', 'POST').status(405).end();
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 256 * 1024) return res.status(413).end();
        chunks.push(chunk);
      }
      if (!size) return res.status(400).end();
      try {
        res.status(200).type('text/plain').send(await chat(Buffer.concat(chunks).toString('utf8')));
      } catch {
        res.status(200).type('text/plain').send(unavailable);
      }
    }
  }
  Controller()(ChatController);
  const controller = ChatController.prototype;
  Req()(controller, 'exchange', 0);
  Res()(controller, 'exchange', 1);
  All('/chatclient')(controller, 'exchange', Object.getOwnPropertyDescriptor(controller, 'exchange'));
  class GenaiModule {}
  Module({ controllers: [ChatController] })(GenaiModule);
  const app = await NestFactory.create(GenaiModule, { logger: false, bodyParser: false });
  instrument(app, 'genai-service');
  await app.init();
  return app;
}
