import { BadRequestException, Controller, Get, HttpCode, Inject, NotFoundException, Post, Put, Res } from '@nestjs/common';
import { body, dateField, integer, route, stringField } from './http.mjs';

const ownerJoin = `SELECT o.id, o.first_name, o.last_name, o.address, o.city, o.telephone,
                         p.id AS pet_id, p.name AS pet_name, p.birth_date, t.id AS type_id, t.name AS type_name
                  FROM owners o LEFT JOIN pets p ON p.owner_id = o.id LEFT JOIN types t ON t.id = p.type_id`;

function pet(row) {
  return {
    id: row.pet_id, name: row.pet_name, birthDate: row.birth_date,
    type: row.type_id == null ? null : { id: row.type_id, name: row.type_name },
  };
}

function ownerValues(req) {
  const input = body(req);
  const fields = ['firstName', 'lastName', 'address', 'city', 'telephone'];
  const values = fields.map(field => {
    const value = stringField(input[field], field);
    if (!value?.trim()) throw new BadRequestException(field + ' is required');
    return value;
  });
  if (!/^\d{1,12}$/.test(values[4])) throw new BadRequestException('telephone must have 1–12 digits');
  return values;
}

function petValues(req) {
  const input = body(req);
  return {
    id: integer(input.id ?? 0, 'id'),
    name: stringField(input.name, 'name'),
    birthDate: dateField(input.birthDate, 'birthDate'),
    typeId: integer(input.typeId ?? 0, 'typeId'),
  };
}

export class CustomersController {
  constructor(db) {
    this.db = db;
  }

  async owners(ownerId) {
    const filter = ownerId == null ? '' : ' WHERE o.id = ?';
    const rows = await this.db.query(ownerJoin + filter + ' ORDER BY o.id, LOWER(p.name), p.id', ownerId == null ? [] : [ownerId]);
    const owners = new Map();
    for (const row of rows) {
      if (!owners.has(row.id)) {
        owners.set(row.id, {
          id: row.id, firstName: row.first_name, lastName: row.last_name, address: row.address,
          city: row.city, telephone: row.telephone, pets: [],
        });
      }
      if (row.pet_id != null) owners.get(row.id).pets.push(pet(row));
    }
    return [...owners.values()];
  }

  listOwners() {
    return this.owners();
  }

  async getOwner(req, res) {
    const [owner] = await this.owners(integer(req.params.ownerId, 'ownerId', 1));
    res.json(owner ?? null);
  }

  async createOwner(req) {
    const values = ownerValues(req);
    const result = await this.db.execute('INSERT INTO owners (first_name, last_name, address, city, telephone) VALUES (?, ?, ?, ?, ?)', values);
    return (await this.owners(result.insertId))[0];
  }

  async updateOwner(req) {
    const id = integer(req.params.ownerId, 'ownerId', 1);
    const result = await this.db.execute('UPDATE owners SET first_name = ?, last_name = ?, address = ?, city = ?, telephone = ? WHERE id = ?', [...ownerValues(req), id]);
    if (result.affectedRows === 0) await this.requireOwner(id);
  }

  async requireOwner(id) {
    const rows = await this.db.query('SELECT id FROM owners WHERE id = ?', [id]);
    if (!rows.length) throw new NotFoundException('Owner ' + id + ' not found');
  }

  listTypes() {
    return this.db.query('SELECT id, name FROM types ORDER BY name');
  }

  async petDetails(id) {
    const [row] = await this.db.query(`SELECT p.id AS pet_id, p.name AS pet_name, p.birth_date, t.id AS type_id, t.name AS type_name,
      o.first_name, o.last_name FROM pets p JOIN owners o ON o.id = p.owner_id
      LEFT JOIN types t ON t.id = p.type_id WHERE p.id = ?`, [id]);
    if (!row) throw new NotFoundException('Pet ' + id + ' not found');
    return { ...pet(row), owner: row.first_name + ' ' + row.last_name };
  }

  getPet(req) {
    return this.petDetails(integer(req.params.petId, 'petId'));
  }

  async createPet(req) {
    const ownerId = integer(req.params.ownerId, 'ownerId', 1);
    const input = petValues(req);
    await this.requireOwner(ownerId);
    const { insertId } = await this.db.execute('INSERT INTO pets (name, birth_date, type_id, owner_id) VALUES (?, ?, ?, ?)',
      [input.name, input.birthDate, input.typeId, ownerId]);
    const { owner, ...created } = await this.petDetails(insertId);
    return created;
  }

  async updatePet(req) {
    // The deployed form identifies the pet by body.id, including when a
    // different owner or pet id is present in the URL.
    const input = petValues(req);
    const result = await this.db.execute(`UPDATE pets SET name = ?, birth_date = ?,
      type_id = COALESCE((SELECT id FROM types WHERE id = ?), type_id) WHERE id = ?`,
      [input.name, input.birthDate, input.typeId, input.id]);
    if (result.affectedRows === 0) await this.petDetails(input.id);
  }
}

Controller()(CustomersController);
Inject('clinical-db')(CustomersController, undefined, 0);
route(CustomersController, 'listOwners', Get('owners'));
route(CustomersController, 'getOwner', Get('owners/:ownerId'));
Res()(CustomersController.prototype, 'getOwner', 1);
route(CustomersController, 'createOwner', Post('owners'));
route(CustomersController, 'updateOwner', Put('owners/:ownerId'), HttpCode(204));
route(CustomersController, 'listTypes', Get('petTypes'));
route(CustomersController, 'getPet', Get('owners/:ownerId/pets/:petId'));
route(CustomersController, 'createPet', Post('owners/:ownerId/pets'));
route(CustomersController, 'updatePet', Put('owners/:ownerId/pets/:petId'), HttpCode(204));
