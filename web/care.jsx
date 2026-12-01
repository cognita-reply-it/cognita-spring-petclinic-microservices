import React from 'react';
import { customerOwners, Field, ownerName, ownerPath, request, Resource, SubmitForm } from './api.jsx';

export function PetForm({ ownerId, petId }) {
  const ownerUrl = customerOwners + '/' + ownerId;
  const url = ownerUrl + '/pets' + (petId ? '/' + petId : '');
  async function load(signal) {
    const [types, data] = await Promise.all([
      request('/api/customer/petTypes', { signal }),
      request(petId ? url : ownerUrl, { signal }),
    ]);
    if (data == null || data === '') return null;
    return { types, pet: petId ? data : { owner: ownerName(data) } };
  }
  return <><h2>Pet</h2><Resource recordName={petId ? 'Pet' : 'Owner'} load={load}>{({ types, pet }) =>
    <SubmitForm url={url} method={petId ? 'PUT' : 'POST'} destination={ownerPath(ownerId)}
      payload={fields => ({ id: pet.id || 0, name: fields.name,
        birthDate: new Date(fields.birthDate + 'T00:00:00Z').toISOString(), typeId: fields.typeId })}>
      <div className="form-group">Owner<p>{pet.owner}</p></div>
      <Field name="name" label="Name" defaultValue={pet.name || ''} />
      <Field name="birthDate" label="Birth date" type="date" defaultValue={pet.birthDate?.slice(0, 10) || ''} />
      <div className="form-group"><label htmlFor="typeId">Type</label>
        <select className="form-control" id="typeId" name="typeId" required defaultValue={pet.type?.id ?? 1}>
          {types.map(type => <option key={type.id} value={type.id}>{type.name}</option>)}
        </select>
      </div>
    </SubmitForm>
  }</Resource></>;
}

function today() {
  const date = new Date();
  const pad = number => String(number).padStart(2, '0');
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
}

export function Visits({ ownerId, petId }) {
  const url = '/api/visit/owners/' + ownerId + '/pets/' + petId + '/visits';
  return <><h2>Visits</h2><Resource load={signal => request(url, { signal })}>
    {visits => <>
      <SubmitForm url={url} payload={fields => ({ date: fields.date || null, description: fields.description })}
        destination={ownerPath(ownerId)} label="Add New Visit">
        <Field name="date" label="Date" type="date" required={false} defaultValue={today()} />
        <div className="form-group"><label htmlFor="description">Description</label>
          <textarea className="form-control" name="description" id="description" required /></div>
      </SubmitForm>
      <h3 className="mt-4">Previous Visits</h3>
      {visits.length ? <table className="table previous-visits"><tbody>
        {visits.map(visit => <tr key={visit.id}><td className="col-sm-2">{visit.date}</td><td>{visit.description}</td></tr>)}
      </tbody></table> : <p>No previous visits.</p>}
    </>}
  </Resource></>;
}

export function Veterinarians() {
  return <><h2>Veterinarians</h2><Resource load={signal => request('/api/vet/vets', { signal })}>
    {vets => <><table className="table table-striped"><thead><tr><th>Name</th><th>Specialties</th></tr></thead>
      <tbody>{vets.map(vet => <tr key={vet.id}><td>{ownerName(vet)}</td>
        <td>{vet.specialties?.map(specialty => specialty.name).join(' ')}</td></tr>)}</tbody>
    </table>{!vets.length && <p role="status">No veterinarians found.</p>}</>}
  </Resource></>;
}
