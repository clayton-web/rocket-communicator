/**
 * Core browser runs in this work package stay on loopback fixtures.
 * The adapter rejects every other host before Chromium launches.
 */
export const CORE_LOOPBACK_HOSTS = ['127.0.0.1', 'localhost'] as const;
