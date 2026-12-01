// Both providers implement chat completions with function calling and float embeddings.
export function createProvider(env, fetchImpl) {
  const provider = env.AI_PROVIDER || 'openai';
  if (!['azure', 'openai'].includes(provider)) throw new Error('Unsupported AI_PROVIDER');
  const azure = provider === 'azure';
  const chatModel = azure ? env.AZURE_OPENAI_CHAT_DEPLOYMENT || 'gpt-4o'
    : env.OPENAI_CHAT_MODEL || 'gpt-4o-mini';
  const embeddingModel = azure ? env.AZURE_OPENAI_EMBEDDING_DEPLOYMENT || 'text-embedding-ada-002'
    : env.OPENAI_EMBEDDING_MODEL || 'text-embedding-ada-002';

  async function request(resource, model, input) {
    const key = azure ? env.AZURE_OPENAI_KEY : env.OPENAI_API_KEY;
    if (!key || key === 'demo') throw new Error('Model credential unavailable');
    let url;
    let auth;
    if (azure) {
      url = new URL('/openai/deployments/' + encodeURIComponent(model) + '/' + resource, env.AZURE_OPENAI_ENDPOINT);
      url.searchParams.set('api-version', env.AZURE_OPENAI_API_VERSION || '2024-10-21');
      auth = { 'api-key': key };
    } else {
      url = new URL((env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '') + '/' + resource);
      auth = { Authorization: 'Bearer ' + key };
    }
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, ...input }),
      signal: AbortSignal.timeout(60000),
      redirect: 'error',
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('Model returned HTTP ' + response.status);
    }
    return response.json();
  }

  return {
    async complete(messages, tools) {
      const result = await request('chat/completions', chatModel, { messages, tools, temperature: 0.7 });
      const message = result.choices?.[0]?.message;
      if (message?.role !== 'assistant') throw new Error('Missing assistant message');
      return message;
    },
    async embed(text) {
      const result = await request('embeddings', embeddingModel, { input: text, encoding_format: 'float' });
      return result.data?.[0]?.embedding;
    },
  };
}
