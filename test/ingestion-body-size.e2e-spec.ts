import { Body, Controller, INestApplication, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AddressInfo } from 'net';
import { request as httpRequest, Server } from 'http';
import { Readable } from 'stream';
import { configureHttpApp } from '../src/configure-http-app';

@Controller('pal')
class BodySizeController {
  @Post('enrolment')
  enrolment(@Body() body: object) {
    return body;
  }

  @Post('assessment')
  assessment(@Body() body: object) {
    return body;
  }

  @Post('programs')
  register(@Body() body: object) {
    return body;
  }
}

describe('Ingestion JSON size limit', () => {
  let app: INestApplication;
  let port: number;
  const maxBytes = 200 * 1024 * 1024;
  const chunk = Buffer.alloc(1024 * 1024, ' ');

  async function sendJson(
    path: string,
    size: number,
  ): Promise<{ status: number; body: string }> {
    function* chunks() {
      yield Buffer.from('{}');
      let remaining = size - 2;
      while (remaining > 0) {
        const length = Math.min(remaining, chunk.length);
        yield chunk.subarray(0, length);
        remaining -= length;
      }
    }

    return new Promise((resolve, reject) => {
      const req = httpRequest(
        {
          hostname: '127.0.0.1',
          port,
          path,
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'content-length': size,
          },
        },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (data: string) => {
            body += data;
          });
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
          res.on('error', reject);
        },
      );
      req.on('error', reject);
      Readable.from(chunks()).pipe(req);
    });
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [BodySizeController],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureHttpApp(app, 'api/v2');
    await app.listen(0, '127.0.0.1');
    const server = app.getHttpServer() as Server;
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await app.close();
  });

  it.each(['enrolment', 'assessment'])(
    'accepts JSON larger than the default limit for %s',
    async (endpoint) => {
      const response = await sendJson(`/api/v2/pal/${endpoint}`, 150 * 1024);
      expect(response.status).toBe(201);
    },
  );

  it('accepts a JSON body of exactly 200 MiB', async () => {
    const response = await sendJson('/api/v2/pal/enrolment', maxBytes);
    expect(response.status).toBe(201);
  }, 120_000);

  it('rejects JSON larger than 200 MiB with HTTP 413', async () => {
    const response = await sendJson('/api/v2/pal/assessment', maxBytes + 1);
    expect(response.status).toBe(413);
    expect(JSON.parse(response.body)).toMatchObject({
      status: 'error',
      message: 'Request body exceeds the allowed size',
    });
  }, 120_000);

  it('preserves the default JSON limit for programme registration', async () => {
    const response = await sendJson('/api/v2/pal/programs', 150 * 1024);
    expect(response.status).toBe(413);
  });
});
