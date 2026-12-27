import { z } from 'zod';

const schema = z.object({ phrase: z.string().trim().max(120) });
const searchable = /[a-z0-9]/gi;

interface Library {
  requireReader(request: Request): Promise<string>;
  find(reader: string, phrase: string): Promise<string[]>;
}

export async function searchBooks(request: Request, library: Library) {
  if (request.method !== 'POST') return new Response(null, { status: 405 });
  const reader = await library.requireReader(request);
  const media = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (media !== 'application/json') return new Response(null, { status: 415 });
  const input = schema.safeParse(await request.json());
  if (!input.success) return new Response(null, { status: 400 });
  const { phrase } = input.data;
  const enoughLetters = (phrase.match(searchable)?.length ?? 0) >= 3;
  const books = enoughLetters ? await library.find(reader, phrase) : [];
  return Response.json({ books });
}
