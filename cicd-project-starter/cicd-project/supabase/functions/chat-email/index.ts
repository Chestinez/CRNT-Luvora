import { handleRequest } from './handler.ts';

Deno.serve((request) => handleRequest(request, (key) => Deno.env.get(key)));
