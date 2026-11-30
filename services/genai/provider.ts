import { Injectable } from '@nestjs/common';

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface Message {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

@Injectable()
export class ModelProvider {
  private async request(kind: 'chat/completions' | 'embeddings', payload: object): Promise<any> {
    const env = process.env;
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    let url: string;
    let model: string;
    if ((env.AI_PROVIDER || 'openai') === 'openai') {
      const base = (env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
      if (env.OPENAI_API_KEY) headers.authorization = 'Bearer ' + env.OPENAI_API_KEY;
      else if (new URL(base).hostname.toLowerCase() === 'api.openai.com') throw new Error('OpenAI API key is missing');
      url = base + '/' + kind;
      model = kind === 'embeddings'
        ? env.OPENAI_EMBEDDING_MODEL || 'text-embedding-3-small'
        : env.OPENAI_MODEL || 'gpt-4o-mini';
    } else if (env.AI_PROVIDER === 'azure') {
      if (!env.AZURE_OPENAI_ENDPOINT || !env.AZURE_OPENAI_KEY) {
        throw new Error('Azure OpenAI endpoint and key are required');
      }
      model = kind === 'embeddings'
        ? env.AZURE_OPENAI_EMBEDDING_DEPLOYMENT || 'text-embedding-3-small'
        : env.AZURE_OPENAI_CHAT_DEPLOYMENT || 'gpt-4o';
      const endpoint = env.AZURE_OPENAI_ENDPOINT.replace(/\/+$/, '');
      url = endpoint + '/openai/deployments/' + encodeURIComponent(model) + '/' + kind
        + '?api-version=' + encodeURIComponent(env.AZURE_OPENAI_API_VERSION || '2024-10-21');
      headers['api-key'] = env.AZURE_OPENAI_KEY;
    } else {
      throw new Error('Unsupported model provider');
    }

    const response = await fetch(url, {
      method: 'POST', redirect: 'error', headers, body: JSON.stringify({ model, ...payload }),
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error('Model provider returned HTTP ' + response.status);
    return response.json();
  }

  async chat(messages: Message[], tools: object[]): Promise<Message> {
    const reply = await this.request('chat/completions', { messages, tools, temperature: 0.7 });
    const message = reply.choices?.[0]?.message;
    if (message?.role !== 'assistant') throw new Error('Invalid chat response');
    return message;
  }

  async embed(input: string[]): Promise<number[][]> {
    const reply = await this.request('embeddings', { input });
    if (!Array.isArray(reply.data) || reply.data.length !== input.length) {
      throw new Error('Missing embeddings');
    }
    return reply.data.sort((a: any, b: any) => a.index - b.index).map((item: any, index: number) => {
      if (item.index !== index || !Array.isArray(item.embedding) || !item.embedding.length
          || !item.embedding.every(Number.isFinite)) throw new Error('Invalid embedding');
      return item.embedding;
    });
  }
}
