'use client';

import { useState } from 'react';
import { filterOwners, fullName, ownerPage, ownersApi, dateLabel, saveOwner, type Owner, type Visit } from '../lib/clinic';
import { Loaded, SaveForm, useData } from './Shared';

export function OwnerTable({ owners }: { owners: Owner[] }) {
  const [query, setQuery] = useState('');
  const rows = filterOwners(owners, query);
  return <>
    <label className="search">Search owners
      <input type="search" placeholder="Search Filter" value={query} onChange={e => setQuery(e.target.value)} />
    </label>
    <div className="table-scroll"><table>
      <thead><tr><th>Name</th><th>Address</th><th>City</th><th>Telephone</th><th>Pets</th></tr></thead>
      <tbody>{rows.map(owner => <tr key={owner.id}>
        <td><a href={ownerPage(owner.id)}>{fullName(owner)}</a></td><td>{owner.address}</td>
        <td>{owner.city}</td><td>{owner.telephone}</td><td>{owner.pets?.map(p => p.name).join(', ')}</td>
      </tr>)}</tbody>
    </table></div>
    {!rows.length && <p role="status">No owners found.</p>}
  </>;
}

export function OwnerList() {
  const state = useData<Owner[]>(ownersApi);
  return <><div className="title-row"><h1>Owners</h1><a className="button" href="/owners/new">Register owner</a></div>
    <Loaded state={state}>{owners => <OwnerTable owners={owners} />}</Loaded></>;
}

export function VisitTable({ visits, format = false }: { visits: Visit[]; format?: boolean }) {
  if (!visits.length) return <p className="muted">No visits recorded.</p>;
  return <div className="table-scroll"><table>
    <thead><tr><th>Visit Date</th><th>Description</th></tr></thead>
    <tbody>{visits.map(v => <tr key={v.id}><td className="date">{format ? dateLabel(v.date) : v.date}</td>
      <td className="lines">{v.description}</td></tr>)}</tbody>
  </table></div>;
}

export function OwnerRecord({ owner }: { owner: Owner }) {
  const base = '/owners/' + owner.id;
  return <>
    <section className="record">
      <h2>{fullName(owner)}</h2>
      <dl className="facts"><div><dt>Address</dt><dd>{owner.address}</dd></div><div><dt>City</dt><dd>{owner.city}</dd></div>
        <div><dt>Telephone</dt><dd>{owner.telephone}</dd></div></dl>
      <div className="actions"><a className="button secondary" href={base + '/edit'}>Edit Owner</a>
        <a className="button" href={base + '/new-pet'}>Add New Pet</a></div>
    </section>
    <h2>Pets and Visits</h2>
    {owner.pets?.length ? owner.pets.map(pet => {
      const petPath = base + '/pets/' + pet.id;
      return <section className="record pet" key={pet.id}>
        <h3><a href={petPath}>{pet.name}</a></h3>
        <dl className="facts"><div><dt>Birth Date</dt><dd>{dateLabel(pet.birthDate)}</dd></div>
          <div><dt>Type</dt><dd>{pet.type?.name}</dd></div></dl>
        <VisitTable visits={pet.visits || []} format />
        <div className="actions"><a href={petPath}>Edit Pet</a><a href={petPath + '/visits'}>Add Visit</a></div>
      </section>;
    }) : <p>No pets registered.</p>}
  </>;
}

export function OwnerDetails({ id }: { id: string }) {
  const state = useData<Owner>('/api/gateway/owners/' + id);
  return <><h1>Owner Information</h1><Loaded state={state}>{owner => <OwnerRecord owner={owner} />}</Loaded></>;
}

export function OwnerFields({ owner }: { owner?: Owner }) {
  return <SaveForm save={form => saveOwner(form, owner)}>
    <label>First name<input name="firstName" autoComplete="given-name" defaultValue={owner?.firstName} required /></label>
    <label>Last name<input name="lastName" autoComplete="family-name" defaultValue={owner?.lastName} required /></label>
    <label>Address<input name="address" autoComplete="street-address" defaultValue={owner?.address} required /></label>
    <label>City<input name="city" autoComplete="address-level2" defaultValue={owner?.city} required /></label>
    <label>Telephone<input type="tel" name="telephone" autoComplete="tel" inputMode="numeric" pattern="[0-9]{12}"
      maxLength={12} placeholder="905554443322" title="Enter 12 digits" defaultValue={owner?.telephone} required /></label>
  </SaveForm>;
}

export function EditOwner({ id }: { id: string }) {
  const state = useData<Owner>(ownersApi + '/' + id);
  return <><h1>Edit Owner</h1><Loaded state={state}>{owner => <OwnerFields owner={owner} />}</Loaded></>;
}
