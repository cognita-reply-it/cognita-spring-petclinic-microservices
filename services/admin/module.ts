import { Controller, Get, Headers, Module, Header, UnauthorizedException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { healthUrl, Service, services } from '../platform/config';

function authorize(header?: string) {
  const token = process.env.ADMIN_TOKEN;
  const digest = (value: string) => createHash('sha256').update(value).digest();
  const matches = (value: string) => timingSafeEqual(digest(header || ''), digest(value));
  if (!token || !(matches('Bearer ' + token) || matches('Basic ' + Buffer.from('admin:' + token).toString('base64'))))
    throw new UnauthorizedException();
}

async function statuses() {
  return Promise.all((Object.keys(services) as Service[]).map(async name => {
    let status = 'DOWN';
    try {
      const response = await fetch(healthUrl(name), {signal: AbortSignal.timeout(2000), redirect: 'error'});
      if (response.ok && (await response.json()).status === 'UP') status = 'UP';
    } catch { /* Unreachable services stay visible. */ }
    return { name, status };
  }));
}

@Controller('admin')
class Operations {
  @Get('services')
  async list(@Headers('authorization') header?: string) {
    authorize(header);
    return statuses();
  }

  @Get()
  @Header('content-type', 'text/html; charset=utf-8')
  @Header('cache-control', 'no-store')
  async dashboard(@Headers('authorization') header?: string) {
    authorize(header);
    const rows = (await statuses()).map(s => '<tr><td>' + s.name + '</td><td>' + s.status + '</td></tr>').join('');
    return '<!doctype html><html lang="en"><title>Petclinic service health</title><main><h1>Service health</h1><table><thead><tr><th>Service</th><th>Status</th></tr></thead><tbody>' + rows + '</tbody></table></main></html>';
  }
}
@Module({controllers: [Operations]})
export class AdminModule {}
