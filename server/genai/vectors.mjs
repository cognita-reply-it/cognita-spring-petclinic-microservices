import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function norm(vector) {
  if (!Array.isArray(vector) || !vector.every(Number.isFinite)) throw new Error('Invalid embedding');
  const length = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  if (!Number.isFinite(length) || length === 0) throw new Error('Invalid embedding norm');
  return length;
}

// Preserve the JsonReader document representation used by the bundled index.
function documentText(value) {
  if (Array.isArray(value)) return '[' + value.map(documentText).join(', ') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.entries(value).map(([key, item]) => key + '=' + documentText(item)).join(', ') + '}';
  }
  return String(value);
}

export async function loadVetIndex({ vectorStorePath, provider, getVets, tempDir = tmpdir() }) {
  let records;
  try {
    records = JSON.parse(await readFile(vectorStorePath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    records = {};
    for (const vet of await getVets()) {
      const text = documentText(vet);
      const id = randomUUID();
      const embedding = await provider.embed(text);
      norm(embedding);
      records[id] = { id, text, embedding, metadata: {} };
    }
    const temp = await mkdtemp(join(tempDir, 'petclinic-vectorstore-'));
    const snapshot = join(temp, 'vectorstore.json');
    await writeFile(snapshot, JSON.stringify(records), { mode: 0o600, flag: 'wx' });
    console.info('Veterinarian vector store saved to ' + snapshot);
  }

  const documents = Object.values(records).map(({ text, embedding }) => {
    if (typeof text !== 'string') throw new Error('Invalid veterinarian document');
    return { text, embedding, norm: norm(embedding) };
  });
  return async function search(vetRequest) {
    const query = await provider.embed(JSON.stringify(vetRequest ?? null));
    const queryNorm = norm(query);
    const matches = documents.map(doc => {
      if (doc.embedding.length !== query.length) throw new Error('Embedding dimensions differ');
      const dot = doc.embedding.reduce((sum, value, i) => sum + value * query[i], 0);
      return { text: doc.text, score: dot / (doc.norm * queryNorm) };
    });
    return matches.filter(match => match.score >= 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, vetRequest == null ? 50 : 20)
      .map(match => match.text);
  };
}
