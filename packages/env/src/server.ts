import "dotenv/config";
import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

export const env = createEnv({
  server: {
    DATABASE_URL: z.string().min(1),
    BETTER_AUTH_SECRET: z.string().min(32),
    BETTER_AUTH_URL: z.url(),
    CORS_ORIGIN: z.url(),
    GEDFLOW_TRUSTED_PROXIES: z.string().optional(),
    GEDFLOW_EMAIL_ENDPOINT: z.url().optional(),
    GEDFLOW_EMAIL_FROM: z.email().optional(),
    GEDFLOW_EMAIL_API_KEY: z.string().optional(),
    GEDFLOW_EMAIL_REQUIRE_VERIFICATION: z.enum(['true', 'false']).default('false'),
    GEDFLOW_SMTP_HOST: z.string().min(1).optional(),
    GEDFLOW_SMTP_PORT: z.coerce.number().int().min(1).max(65535).optional(),
    GEDFLOW_SMTP_SECURITY: z.enum(['starttls', 'tls']).optional(),
    GEDFLOW_SMTP_USER: z.string().min(1).optional(),
    GEDFLOW_SMTP_PASSWORD: z.string().min(1).optional(),
    NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  },
  runtimeEnv: process.env,
  emptyStringAsUndefined: true,
});
