import { Controller, Get, Inject, Module } from '@nestjs/common';

interface Vet {
  id: number;
  firstName: string | null;
  lastName: string | null;
  specialties: { id: number; name: string | null }[];
  nrOfSpecialties: number;
}

interface Database {
  query(sql: string): Promise<{ rows: Vet[] }>;
}

@Controller('vets')
class VetsController {
  private readonly cacheEnabled = process.env.NODE_ENV === 'production';
  private cached?: { expires: number; vets: Vet[] };

  constructor(@Inject('DB') private readonly db: Database) {}

  @Get()
  async list(): Promise<Vet[]> {
    if (this.cached && Date.now() < this.cached.expires) return this.cached.vets;
    const { rows } = await this.db.query(`
      SELECT v.id, v.first_name AS "firstName", v.last_name AS "lastName",
             COALESCE(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name)
                      ORDER BY lower(s.name) NULLS FIRST, s.id)
                      FILTER (WHERE s.id IS NOT NULL), '[]'::jsonb) AS specialties,
             count(s.id)::integer AS "nrOfSpecialties"
        FROM vets.vets v
        LEFT JOIN vets.vet_specialties vs ON vs.vet_id = v.id
        LEFT JOIN vets.specialties s ON s.id = vs.specialty_id
       GROUP BY v.id
       ORDER BY v.id
    `);
    if (this.cacheEnabled) this.cached = { expires: Date.now() + 60_000, vets: rows };
    return rows;
  }
}

@Module({ controllers: [VetsController] })
export class VetsModule {}
