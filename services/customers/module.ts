import {
  BadRequestException, Body, Controller, Get, Header, HttpCode, Inject, Module,
  NotFoundException, Param, Post, Put,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { dateField, integer, requestObject, textField } from './validation';

const ownerFields = 'id, first_name AS "firstName", last_name AS "lastName", address, city, telephone';
const ownerList = `
  SELECT o.id, o.first_name AS "firstName", o.last_name AS "lastName", o.address, o.city, o.telephone,
         COALESCE((
           SELECT json_agg(json_build_object(
             'id', p.id, 'name', p.name, 'birthDate', to_char(p.birth_date, 'YYYY-MM-DD'),
             'type', json_build_object('id', t.id, 'name', t.name)
           ) ORDER BY lower(p.name) NULLS FIRST, p.id)
           FROM customers.pets p JOIN customers.types t ON t.id = p.type_id
           WHERE p.owner_id = o.id
         ), '[]'::json) AS pets
  FROM customers.owners o`;

function ownerValues(body: unknown) {
  const data = requestObject(body);
  const telephone = textField(data.telephone, 'telephone', 12);
  if (!/^\d{1,12}$/.test(telephone)) throw new BadRequestException('telephone must contain up to 12 digits');
  return [
    textField(data.firstName, 'firstName', 30), textField(data.lastName, 'lastName', 30),
    textField(data.address, 'address', 255), textField(data.city, 'city', 80), telephone,
  ];
}

@Controller()
class CustomersController {
  constructor(@Inject('DB') private readonly db: Pool) {}

  @Get('owners')
  async owners() {
    return (await this.db.query(ownerList + ' ORDER BY o.id')).rows;
  }

  @Get('owners/:ownerId')
  @Header('Content-Type', 'application/json')
  async owner(@Param('ownerId') ownerId: string) {
    const result = await this.db.query(ownerList + ' WHERE o.id = $1', [integer(ownerId, 'ownerId')]);
    // The Spring endpoint serializes Optional.empty() as a successful JSON null.
    return result.rows[0] ?? 'null';
  }

  @Post('owners')
  async createOwner(@Body() body: unknown) {
    const result = await this.db.query(`
      INSERT INTO customers.owners (first_name, last_name, address, city, telephone)
      VALUES ($1, $2, $3, $4, $5) RETURNING ${ownerFields}`, ownerValues(body));
    return { ...result.rows[0], pets: [] };
  }

  @Put('owners/:ownerId')
  @HttpCode(204)
  async updateOwner(@Param('ownerId') ownerId: string, @Body() body: unknown) {
    const result = await this.db.query(`
      UPDATE customers.owners SET first_name = $1, last_name = $2, address = $3, city = $4, telephone = $5
      WHERE id = $6 RETURNING id`, [...ownerValues(body), integer(ownerId, 'ownerId')]);
    if (!result.rows.length) throw new NotFoundException(`Owner ${ownerId} not found`);
  }

  @Get('petTypes')
  async types() {
    return (await this.db.query('SELECT id, name FROM customers.types ORDER BY name, id')).rows;
  }

  @Get('owners/:owner/pets/:petId')
  async pet(@Param('petId') petId: string) {
    const result = await this.db.query(`
      SELECT p.id, p.name, to_char(p.birth_date, 'YYYY-MM-DD') AS "birthDate",
             concat(o.first_name, ' ', o.last_name) AS owner, json_build_object('id', t.id, 'name', t.name) AS type
      FROM customers.pets p
      JOIN customers.owners o ON o.id = p.owner_id JOIN customers.types t ON t.id = p.type_id
      WHERE p.id = $1`, [integer(petId, 'petId', -2147483648)]);
    if (!result.rows.length) throw new NotFoundException(`Pet ${petId} not found`);
    return result.rows[0];
  }

  @Post('owners/:ownerId/pets')
  async createPet(@Param('ownerId') ownerId: string, @Body() body: unknown) {
    const data = requestObject(body);
    const owner = integer(ownerId, 'ownerId');
    const type = integer(data.typeId, 'typeId');
    const result = await this.db.query(`
      WITH new_pet AS (
        INSERT INTO customers.pets (name, birth_date, owner_id, type_id)
        SELECT $1, $2::date, o.id, t.id FROM customers.owners o CROSS JOIN customers.types t
        WHERE o.id = $3 AND t.id = $4
        RETURNING id, name, birth_date, type_id
      )
      SELECT p.id, p.name, to_char(p.birth_date, 'YYYY-MM-DD') AS "birthDate",
             json_build_object('id', t.id, 'name', t.name) AS type
      FROM new_pet p JOIN customers.types t ON t.id = p.type_id`,
    [textField(data.name, 'name', 30), dateField(data.birthDate, 'birthDate'), owner, type]);
    if (!result.rows.length) {
      const found = await this.db.query('SELECT id FROM customers.owners WHERE id = $1', [owner]);
      if (!found.rows.length) throw new NotFoundException(`Owner ${ownerId} not found`);
      throw new BadRequestException(`Unknown pet type ${type}`);
    }
    return result.rows[0];
  }

  @Put('owners/:owner/pets/:petId')
  @HttpCode(204)
  async updatePet(@Body() body: unknown) {
    const data = requestObject(body);
    // Existing clients supply the entity ID in the form payload.
    const id = integer(data.id ?? 0, 'id', -2147483648);
    const typeId = integer(data.typeId ?? 0, 'typeId', -2147483648);
    const result = await this.db.query(`
      UPDATE customers.pets SET name = $1, birth_date = $2,
             type_id = COALESCE((SELECT id FROM customers.types WHERE id = $3), type_id)
      WHERE id = $4 RETURNING id`,
    [textField(data.name, 'name', 30), dateField(data.birthDate, 'birthDate'), typeId, id]);
    if (!result.rows.length) throw new NotFoundException(`Pet ${id} not found`);
  }
}

@Module({ controllers: [CustomersController] })
export class CustomersModule {}
