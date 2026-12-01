import React, { useState } from 'react';
import { customerOwners, Field, ownerName, ownerPath, request, Resource, SubmitForm } from './api.jsx';

const ownerFields = [
  ['firstName', 'First name'], ['lastName', 'Last name'], ['address', 'Address'],
  ['city', 'City'], ['telephone', 'Telephone'],
];

function includesValue(value, query) {
  if (value == null) return false;
  if (typeof value === 'object') return Object.values(value).some(item => includesValue(item, query));
  return String(value).toLowerCase().includes(query);
}

function OwnerTable({ owners }) {
  const [filter, setFilter] = useState('');
  const query = filter.trim().toLowerCase();
  const matches = owners.filter(owner => query.startsWith('!')
    ? !includesValue(owner, query.slice(1)) : includesValue(owner, query));
  return <>
    <input className="form-control owner-filter" placeholder="Search Filter" aria-label="Search Filter"
      value={filter} onChange={event => setFilter(event.target.value)} />
    <div className="table-responsive"><table className="table table-striped owners-table">
      <thead><tr><th>Name</th><th className="address">Address</th><th>City</th><th>Telephone</th><th className="pets">Pets</th></tr></thead>
      <tbody>{matches.map(owner => <tr key={owner.id}>
        <td><a href={'#!' + ownerPath(owner.id)}>{ownerName(owner)}</a></td>
        <td className="address">{owner.address}</td><td>{owner.city}</td><td>{owner.telephone}</td>
        <td className="pets">{owner.pets?.map(pet => pet.name).join(' ')}</td>
      </tr>)}</tbody>
    </table></div>
    {!matches.length && <p role="status">No owners found.</p>}
  </>;
}

export function Owners() {
  return <><h2>Owners</h2><Resource load={signal => request(customerOwners, { signal })}>
    {owners => <OwnerTable owners={owners} />}
  </Resource></>;
}

export function OwnerForm({ ownerId }) {
  const url = ownerId ? customerOwners + '/' + ownerId : customerOwners;
  return <><h2>Owner</h2><Resource recordName="Owner" load={signal => ownerId ? request(url, { signal }) : Promise.resolve({})}>
    {owner => <SubmitForm url={url} method={ownerId ? 'PUT' : 'POST'}
      payload={fields => ({ ...owner, ...fields })}
      destination={ownerId ? ownerPath(ownerId) : '/owners'}>
      {ownerFields.map(([name, label]) => <Field key={name} name={name} label={label}
        defaultValue={owner[name] || ''} {...(name === 'telephone' ? {
          pattern: '[0-9]{12}', maxLength: 12, placeholder: '905554443322', inputMode: 'numeric',
          title: 'Enter 12 digits',
        } : {})} />)}
    </SubmitForm>}
  </Resource></>;
}

function displayDate(value) {
  if (!value) return '';
  const date = new Date(value.slice(0, 10) + 'T00:00:00Z');
  if (Number.isNaN(date.getTime())) return value;
  const month = date.toLocaleString('en', { month: 'short', timeZone: 'UTC' });
  return [date.getUTCFullYear(), month, String(date.getUTCDate()).padStart(2, '0')].join(' ');
}

function PetsAndVisits({ pets = [], ownerId }) {
  return <><h2>Pets and Visits</h2>
    {!pets.length && <p>No pets recorded.</p>}
    <table className="table table-striped pet-summary"><tbody>{pets.map(pet => {
      const petUrl = '#!/owners/' + ownerId + '/pets/' + pet.id;
      return <tr key={pet.id}><td><dl>
        <dt>Name</dt><dd><a href={petUrl}>{pet.name}</a></dd>
        <dt>Birth Date</dt><dd>{displayDate(pet.birthDate)}</dd>
        <dt>Type</dt><dd>{pet.type?.name}</dd>
      </dl></td><td>
        <table className="table previous-visits"><thead><tr><th>Visit Date</th><th>Description</th></tr></thead>
          <tbody>{pet.visits?.map(visit => <tr key={visit.id}>
            <td>{displayDate(visit.date)}</td><td>{visit.description}</td>
          </tr>)}</tbody>
        </table>
        <div className="pet-links"><a href={petUrl}>Edit Pet</a><a href={petUrl + '/visits'}>Add Visit</a></div>
      </td></tr>;
    })}</tbody></table>
  </>;
}

export function OwnerDetails({ ownerId }) {
  return <><h2>Owner Information</h2><Resource recordName="Owner" load={signal => request('/api/gateway/owners/' + ownerId, { signal })}>
    {owner => <>
      <table className="table table-striped"><tbody>
        <tr><th className="col-sm-3">Name</th><td><strong>{ownerName(owner)}</strong></td></tr>
        {ownerFields.slice(2).map(([field, label]) => <tr key={field}><th>{label}</th><td>{owner[field]}</td></tr>)}
        <tr><td><a className="btn btn-primary" href={'#!/owners/' + ownerId + '/edit'}>Edit Owner</a></td>
          <td><a className="btn btn-primary" href={'#!/owners/' + ownerId + '/new-pet'}>Add New Pet</a></td></tr>
      </tbody></table>
      <PetsAndVisits ownerId={ownerId} pets={owner.pets} />
    </>}
  </Resource></>;
}
