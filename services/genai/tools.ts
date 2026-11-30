import { Injectable } from '@nestjs/common';
import { serviceUrl } from '../platform/config';
import { ModelProvider, ToolCall } from './provider';

const string = { type: 'string' };
const integer = { type: 'integer' };
function object(properties: Record<string, object>, required = Object.keys(properties)) {
  return { type: 'object', properties, required, additionalProperties: false };
}
function tool(name: string, description: string, parameters: object) {
  return { type: 'function', function: { name, description, parameters } };
}

export const clinicalTools = [
  tool('listOwners', 'List the owners and their pets at the pet clinic.', object({})),
  tool('addOwnerToPetclinic', 'Register an owner with their first and last names, address, city and 10-digit phone number.',
    object({ ownerRequest: object({ firstName: string, lastName: string, address: string, city: string, telephone: string }) })),
  tool('addPetToOwner', 'Add a pet to an existing owner. Pet type IDs: cat 1, dog 2, lizard 3, snake 4, bird 5, hamster 6.',
    object({ ownerId: integer, petRequest: object({ name: string, birthDate: { type: 'string', format: 'date' },
      typeId: integer, id: integer }, ['name', 'birthDate', 'typeId']) })),
  tool('listVets', 'Find veterinarians by name, ID, or specialty. Omit the filter to list veterinarians.',
    object({ vetRequest: object({ id: integer, firstName: string, lastName: string, specialties: {
      type: 'array', items: object({ id: integer, name: string }, []),
    } }, []) }, [])),
];

async function clinicalRequest(service: 'vets' | 'customers', path: string, body?: object): Promise<any> {
  const response = await fetch(serviceUrl(service).replace(/\/+$/, '') + path, {
    method: body ? 'POST' : 'GET', redirect: 'error',
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error('Clinical service returned HTTP ' + response.status);
  return response.json();
}

function cosine(a: number[], b: number[]): number {
  if (a.length !== b.length) throw new Error('Embedding dimensions differ');
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return normA && normB ? dot / Math.sqrt(normA * normB) : 0;
}

@Injectable()
export class ClinicTools {
  private vectors = new Map<string, number[]>();
  // Serialize refreshes so simultaneous searches do not re-embed the same directory.
  private refresh: Promise<void> = Promise.resolve();

  constructor(private readonly provider: ModelProvider) {}

  private async refreshVectors(): Promise<Map<string, number[]>> {
    const records = await clinicalRequest('vets', '/vets');
    if (!Array.isArray(records)) throw new Error('Invalid veterinarian directory');
    const documents = records.map(record => JSON.stringify(record));
    const missing = documents.filter(document => !this.vectors.has(document));
    const next = new Map<string, number[]>();
    for (let i = 0; i < missing.length; i += 64) {
      const batch = missing.slice(i, i + 64);
      const generated = await this.provider.embed(batch);
      batch.forEach((document, index) => next.set(document, generated[index]));
    }
    // Publish a complete snapshot only after all embeddings succeed. Preserve source order for ties.
    this.vectors = new Map(documents.map(document => [document, next.get(document) ?? this.vectors.get(document)!]));
    return this.vectors;
  }

  private async listVets(filter?: object): Promise<string[]> {
    const snapshot = this.refresh.then(() => this.refreshVectors());
    this.refresh = snapshot.then(() => {}, () => {});
    const vectors = await snapshot;
    if (!filter || !Object.keys(filter).length) return [...vectors.keys()].slice(0, 50);
    if (!vectors.size) return [];
    const [query] = await this.provider.embed([JSON.stringify(filter)]);
    return [...vectors].map(([document, vector]) => ({ document, score: cosine(query, vector) }))
      .sort((a, b) => b.score - a.score).slice(0, 20).map(result => result.document);
  }

  async execute(call: ToolCall): Promise<any> {
    const args = JSON.parse(call.function.arguments);
    switch (call.function.name) {
      case 'listOwners':
        return clinicalRequest('customers', '/owners');
      case 'listVets':
        return this.listVets(args.vetRequest);
      case 'addOwnerToPetclinic': {
        const owner = args.ownerRequest;
        if (!owner || ['firstName', 'lastName', 'address', 'city', 'telephone'].some(field =>
          typeof owner[field] !== 'string' || !owner[field].trim())) throw new Error('Incomplete owner');
        const { firstName, lastName, address, city, telephone } = owner;
        return clinicalRequest('customers', '/owners', { firstName, lastName, address, city, telephone });
      }
      case 'addPetToOwner': {
        const pet = args.petRequest;
        if (!Number.isSafeInteger(args.ownerId) || args.ownerId <= 0 || !pet
          || typeof pet.name !== 'string' || !pet.name.trim() || typeof pet.birthDate !== 'string'
          || !Number.isInteger(pet.typeId) || pet.typeId < 1 || pet.typeId > 6) throw new Error('Invalid pet');
        const { name, birthDate, typeId } = pet;
        return clinicalRequest('customers', '/owners/' + args.ownerId + '/pets', { name, birthDate, typeId });
      }
      default: throw new Error('Unknown clinical tool');
    }
  }
}
