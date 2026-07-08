/**
 * ConnectHub — Client-Side Configuration Module
 *
 * This ES module reads values injected by the server via
 * <script src="/config.js"> (served by Express clientConfig route),
 * which sets window.__SUPABASE_URL__, window.__SUPABASE_ANON_KEY__,
 * and window.CONNECTHUB_CONFIG before any module runs.
 *
 * Usage: import { SUPABASE_URL, WEBRTC_CONFIG } from './config.js';
 */

// Read from server-injected globals (set by /config.js plain script tag).
// Safe fallbacks ensure the module never throws even if config is missing.
const _cfg = (typeof window !== 'undefined' && window.CONNECTHUB_CONFIG) || {};

export const SUPABASE_URL     = _cfg.SUPABASE_URL     || (typeof window !== 'undefined' ? window.__SUPABASE_URL__     || '' : '');
export const SUPABASE_ANON_KEY = _cfg.SUPABASE_ANON_KEY || (typeof window !== 'undefined' ? window.__SUPABASE_ANON_KEY__ || '' : '');
export const SOCKET_URL       = _cfg.SOCKET_URL        || (typeof window !== 'undefined' ? window.location.origin      : '');
export const API_BASE         = _cfg.API_BASE          || '/api';

/**
 * WebRTC ICE server configuration.
 * Uses public Google STUN servers. For production, add your own TURN server.
 */
export const WEBRTC_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun.relay.metered.ca:80' }
  ],
  iceCandidatePoolSize: 10
};

export const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50 MB

/**
 * Check whether Supabase has been configured.
 * Useful for showing a setup warning in development.
 */
export const isConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

// Log a helpful warning in development if keys are missing
if (typeof window !== 'undefined' && !isConfigured) {
  console.warn(
    '[ConnectHub] Supabase is not configured.\n' +
    'Copy .env.example to .env and set SUPABASE_URL + SUPABASE_ANON_KEY,\n' +
    'then restart the server.'
  );
}
