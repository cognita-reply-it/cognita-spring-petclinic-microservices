import { serviceUrl } from '../platform.mjs';

const string = { type: 'string' };
const integer = { type: 'integer' };
function object(properties, required = []) {
  return { type: 'object', properties, required, additionalProperties: false };
}
function tool(name, description, parameters) {
  return { type: 'function', function: { name, description, parameters } };
}
const ownerFields = { firstName: string, lastName: string, address: string, city: string, telephone: string };
const owner = object(ownerFields, Object.keys(ownerFields));
const specialty = object({ id: integer, name: string });
const vet = object({ id: integer, firstName: string, lastName: string, specialties: { type: 'array', items: specialty } });
const pet = object({ id: integer, birthDate: { type: 'string', format: 'date' }, name: string, typeId: integer },
  ['birthDate', 'name', 'typeId']);

export const tools = [
  tool('listOwners', 'List the owners that the pet clinic has', object({})),
  tool('addOwnerToPetclinic', 'Add a new pet owner to the pet clinic. Include separate first and last names, an address, city and a 10-digit phone number.',
    object({ ownerRequest: owner }, ['ownerRequest'])),
  tool('listVets', 'List the veterinarians that the pet clinic has', object({ vetRequest: vet })),
  tool('addPetToOwner', 'Add a pet with the specified typeId to the owner identified by ownerId. Allowed types: 1 cat, 2 dog, 3 lizard, 4 snake, 5 bird, 6 hamster.',
    object({ ownerId: integer, petRequest: pet }, ['ownerId', 'petRequest'])),
];

function fields(value, names) {
  return Object.fromEntries(names.map(name => [name, value[name] ?? null]));
}
function petDetails(value) {
  if (!value) return null;
  return { ...fields(value, ['id', 'name', 'birthDate']), type: value.type ? { name: value.type.name } : null,
    visits: value.visits?.map(visit => fields(visit, ['id', 'petId', 'date', 'description'])) ?? null };
}
function ownerDetails(value) {
  if (!value) return null;
  return { ...fields(value, ['id', ...Object.keys(ownerFields)]), pets: value.pets?.map(petDetails) ?? null };
}

export function createClinicalClient(fetchImpl) {
  return async function clinical(service, path, body) {
    const url = serviceUrl(service) + path;
    const init = body === undefined ? { method: 'GET' } : { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    const response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(10000), redirect: 'error' });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('Clinical service returned HTTP ' + response.status);
    }
    const result = await response.text();
    return result ? JSON.parse(result) : null;
  };
}

export function createToolExecutor(clinical, search) {
  return async function execute(name, args) {
    switch (name) {
      case 'listOwners':
        return (await clinical('customers', '/owners')).map(ownerDetails);
      case 'addOwnerToPetclinic':
        return ownerDetails(await clinical('customers', '/owners', fields(args.ownerRequest, Object.keys(ownerFields))));
      case 'addPetToOwner': {
        if (!Number.isSafeInteger(args.ownerId)) throw new Error('Invalid owner identifier');
        const request = { id: args.petRequest.id ?? 0, ...fields(args.petRequest, ['birthDate', 'name', 'typeId']) };
        return petDetails(await clinical('customers', '/owners/' + args.ownerId + '/pets', request));
      }
      case 'listVets': {
        if (args.vetRequest == null) return search(null);
        const request = fields(args.vetRequest, ['id', 'firstName', 'lastName', 'specialties']);
        request.specialties = request.specialties?.map(item => fields(item, ['id', 'name'])) ?? null;
        return search(request);
      }
      default:
        throw new Error('Unknown clinic tool');
    }
  };
}
