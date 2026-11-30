'use client';

import {
  fullName, ownersApi, petApi, visitApi, savePet, saveVisit, today,
  type Named, type Owner, type Pet, type Visit, type Vet,
} from '../lib/clinic';
import { Loaded, SaveForm, useData } from './Shared';
import { VisitTable } from './Owners';

export function PetFields({ owner, ownerName, pet, types }: {
  owner: string; ownerName: string; pet?: Pet; types: Named[];
}) {
  return <SaveForm save={form => savePet(form, owner, pet)}>
    <div><strong>Owner</strong><p>{ownerName}</p></div>
    <label>Name<input name="name" defaultValue={pet?.name} required /></label>
    <label>Birth date<input type="date" name="birthDate" defaultValue={pet?.birthDate?.slice(0, 10)} required /></label>
    <label>Type<select name="typeId" defaultValue={pet?.type.id ?? 1} required>
      {types.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
    </select></label>
  </SaveForm>;
}

export function PetForm({ owner, pet }: { owner: string; pet?: string }) {
  const types = useData<Named[]>('/api/customer/petTypes');
  const record = useData<Owner | Pet>(pet ? petApi(owner, pet) : ownersApi + '/' + owner);
  return <><h1>{pet ? 'Edit Pet' : 'Add New Pet'}</h1>
    <Loaded state={types}>{choices => <Loaded state={record}>{data => {
      if ('firstName' in data) return <PetFields owner={owner} types={choices} ownerName={fullName(data)} />;
      return <PetFields owner={owner} types={choices} pet={data} ownerName={data.owner || ''} />;
    }}</Loaded>}</Loaded></>;
}

export function Visits({ owner, pet }: { owner: string; pet: string }) {
  const visits = useData<Visit[]>(visitApi(owner, pet));
  return <><h1>Visits</h1>
    <SaveForm save={form => saveVisit(form, owner, pet)} label="Add New Visit">
      <label>Date<input type="date" name="date" defaultValue={today()} /></label>
      <label>Description<textarea name="description" rows={4} required /></label>
    </SaveForm>
    <h2>Previous Visits</h2>
    <Loaded state={visits}>{rows => <VisitTable visits={rows} />}</Loaded></>;
}

export function VetTable({ vets }: { vets: Vet[] }) {
  return <div className="table-scroll"><table>
    <thead><tr><th>Name</th><th>Specialties</th></tr></thead>
    <tbody>{vets.map(vet => <tr key={vet.id}><td>{fullName(vet)}</td>
      <td>{vet.specialties?.map(s => s.name).join(', ') || '—'}</td></tr>)}</tbody>
  </table></div>;
}

export function Veterinarians() {
  const state = useData<Vet[]>('/api/vet/vets');
  return <><h1>Veterinarians</h1><Loaded state={state}>{vets => <VetTable vets={vets} />}</Loaded></>;
}
