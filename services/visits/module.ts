import {
  BadGatewayException, BadRequestException, Body, Controller, Get, Inject,
  Module, NotFoundException, Param, Post, Query, ServiceUnavailableException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { dateField, integer, requestObject } from '../customers/validation';
import { serviceUrl } from '../platform/config';

const fields = 'id, pet_id AS "petId", to_char(visit_date, \'YYYY-MM-DD\') AS date, description';

@Controller()
class VisitsController {
  constructor(@Inject('DB') private readonly db: Pool) {}

  @Post('owners/:owner/pets/:petId/visits')
  async create(@Param('petId') petId: string, @Body() body: unknown) {
    const id = integer(petId, 'petId');
    const data = requestObject(body);
    const description = data.description ?? null;
    if (description !== null && (typeof description !== 'string' || description.length > 8192)) {
      throw new BadRequestException('description must contain at most 8192 characters');
    }
    const date = data.date === undefined ? new Date().toISOString().slice(0, 10) : dateField(data.date, 'date');
    await this.requirePet(id);
    const result = await this.db.query(`
      INSERT INTO visits.visits (pet_id, visit_date, description)
      VALUES ($1, $2, $3) RETURNING ${fields}`, [id, date, description]);
    return result.rows[0];
  }

  private async requirePet(id: number) {
    // Customers owns the pet table and accepts an owner placeholder on this route.
    let response: Response;
    try {
      response = await fetch(`${serviceUrl('customers')}/owners/_/pets/${id}`, {
        signal: AbortSignal.timeout(3000),
      });
    } catch {
      throw new ServiceUnavailableException('Customers service unavailable');
    }
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 404) throw new NotFoundException(`Pet ${id} not found`);
      throw new BadGatewayException('Customers service failed to confirm pet');
    }
    const pet: unknown = await response.json().catch(() => null);
    if (!pet || typeof pet !== 'object' || !('id' in pet) || pet.id !== id) {
      throw new BadGatewayException('Invalid pet lookup response');
    }
  }

  @Get('owners/:owner/pets/:petId/visits')
  async byPet(@Param('petId') petId: string) {
    const result = await this.db.query(`SELECT ${fields} FROM visits.visits WHERE pet_id = $1 ORDER BY id`,
      [integer(petId, 'petId')]);
    return result.rows;
  }

  @Get('pets/visits')
  async batch(@Query('petId') petId?: string | string[]) {
    if (petId === undefined) throw new BadRequestException('petId is required');
    if (petId === '') return { items: [] };
    const values = Array.isArray(petId) ? petId : [petId];
    const ids = values.flatMap(value => value.split(',')).map(value => integer(value.trim(), 'petId', -2147483648));
    const result = await this.db.query(`
      SELECT ${fields} FROM visits.visits WHERE pet_id = ANY($1::integer[]) ORDER BY id`, [ids]);
    return { items: result.rows };
  }
}

@Module({ controllers: [VisitsController] })
export class VisitsModule {}
