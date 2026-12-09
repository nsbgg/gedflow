import { z } from 'zod';
import { publicProcedure, router } from '../index';
import { placeGeocoder } from '../services/place-geocoding';

export const geocodingRouter = router({
  // Guest trees use the same lookup; only a place string, never a genealogy record.
  search: publicProcedure.input(z.object({ query: z.string().trim().min(2).max(200) }).strict())
    .query(({ ctx, input }) => placeGeocoder.search(input.query, { ip: ctx.clientAddress || 'unknown', userId: ctx.session?.user.id })),
  reverse: publicProcedure.input(z.object({ lat: z.number().finite().min(-90).max(90), lon: z.number().finite().min(-180).max(180) }).strict())
    .query(({ ctx, input }) => placeGeocoder.reverse(input.lat, input.lon, { ip: ctx.clientAddress || 'unknown', userId: ctx.session?.user.id })),
});
