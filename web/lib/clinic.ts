export interface Named { id: number; name: string }
export interface Visit { id: number; date: string; description: string }
export interface Pet extends Named {
  birthDate: string;
  type: Named;
  owner?: string;
  visits?: Visit[];
}
export interface Owner {
  id: number;
  firstName: string;
  lastName: string;
  address: string;
  city: string;
  telephone: string;
  pets?: Pet[];
}
export interface Vet { id: number; firstName: string; lastName: string; specialties?: Named[] }

export type Route =
  | { screen: 'welcome' | 'owners' | 'vets' | 'newOwner' }
  | { screen: 'owner' | 'editOwner' | 'newPet'; owner: string }
  | { screen: 'editPet' | 'visits'; owner: string; pet: string };

export function routeFor(path: string, hash = ''): Route {
  const source = /^#!?\//.test(hash) ? hash.replace(/^#!/, '').replace(/^#/, '') : path;
  const parts = source.split('?')[0].split('/').filter(Boolean);
  const [section, second, third, fourth, fifth] = parts;
  if (section === 'vets' && parts.length === 1) return { screen: 'vets' };
  if (section === 'owners') {
    if (parts.length === 1) return { screen: 'owners' };
    if (parts.length === 2 && second === 'new') return { screen: 'newOwner' };
    if (parts.length === 3 && second === 'details' && /^\d+$/.test(third)) {
      return { screen: 'owner', owner: third };
    }
    if (/^\d+$/.test(second)) {
      if (parts.length === 3 && third === 'edit') return { screen: 'editOwner', owner: second };
      if (parts.length === 3 && third === 'new-pet') return { screen: 'newPet', owner: second };
      if (third === 'pets' && /^\d+$/.test(fourth)) {
        if (parts.length === 4) return { screen: 'editPet', owner: second, pet: fourth };
        if (parts.length === 5 && fifth === 'visits') return { screen: 'visits', owner: second, pet: fourth };
      }
    }
  }
  return { screen: 'welcome' };
}

export const ownersApi = '/api/customer/owners';
export const petApi = (owner: string, pet?: string) =>
  ownersApi + '/' + owner + '/pets' + (pet ? '/' + pet : '');
export const visitApi = (owner: string, pet: string) => '/api/visit/owners/' + owner + '/pets/' + pet + '/visits';
export const ownerPage = (owner: string | number) => '/owners/details/' + owner;
export const fullName = ({ firstName, lastName }: { firstName: string; lastName: string }) => firstName + ' ' + lastName;

export async function request<T>(url: string, options: RequestInit = {}): Promise<T | null> {
  const response = await fetch(url, { cache: 'no-store', ...options });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    const fields = Array.isArray(error?.errors) ? error.errors
      .map((e: { field?: string; defaultMessage?: string }) => [e?.field, e?.defaultMessage].filter(Boolean).join(': '))
      .filter(Boolean).join('\n') : '';
    throw new Error([error?.message || error?.error || 'Request failed (' + response.status + ')', fields].filter(Boolean).join('\n'));
  }
  const text = await response.text();
  if (!text.trim()) return null;
  if (response.headers.get('content-type')?.includes('json')) return JSON.parse(text) as T | null;
  return text as T;
}

function write(url: string, method: string, data: unknown) {
  return request(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
}

export async function saveOwner(form: FormData, owner?: Owner) {
  const fields = Object.fromEntries(form.entries());
  await write(owner ? ownersApi + '/' + owner.id : ownersApi, owner ? 'PUT' : 'POST', { ...owner, ...fields });
  return owner ? ownerPage(owner.id) : '/owners';
}

export async function savePet(form: FormData, owner: string, pet?: Pet) {
  const id = pet?.id;
  await write(petApi(owner, id ? String(id) : undefined), id ? 'PUT' : 'POST', {
    id: id ?? 0, name: form.get('name'), birthDate: form.get('birthDate'), typeId: form.get('typeId'),
  });
  return ownerPage(owner);
}

export async function saveVisit(form: FormData, owner: string, pet: string) {
  await write(visitApi(owner, pet), 'POST', { date: form.get('date') || null, description: form.get('description') });
  return ownerPage(owner);
}

export async function chatReply(query: string): Promise<string> {
  const response = await fetch('/api/genai/chatclient', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(query),
  });
  if (!response.ok) throw new Error('Chat is currently unavailable');
  return response.text();
}

export function filterOwners(owners: Owner[], search: string) {
  let query = search.trim().toLowerCase();
  if (!query) return owners;
  let negate = false;
  while (query.startsWith('!')) {
    negate = !negate;
    query = query.slice(1);
  }
  const contains = (value: unknown): boolean => {
    if (value === null || value === undefined) return false;
    if (typeof value === 'object') return Object.values(value).some(contains);
    return String(value).toLowerCase().includes(query);
  };
  return owners.filter(owner => {
    const matches = fullName(owner).toLowerCase().includes(query) || contains(owner);
    return negate ? !matches : matches;
  });
}

export function dateLabel(iso: string) {
  if (!iso) return '';
  const [year, month, day] = iso.slice(0, 10).split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return months[Number(month) - 1] && day ? [year, months[Number(month) - 1], day].join(' ') : iso;
}

export function today() {
  const now = new Date();
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
}
