/**
 * ConnectHub — Supabase Auth Client
 * Uses the UMD Supabase bundle served locally from /vendor/supabase.js
 * (loaded via <script> tag in HTML before this module runs).
 * No CDN ESM imports — avoids all CSP / blocked-script issues.
 */

// The UMD bundle exposes window.supabase = { createClient }
function getCreateClient() {
  if (window.supabase && window.supabase.createClient) {
    return window.supabase.createClient;
  }
  // Fallback namespace used by some Supabase UMD builds
  if (window.supabaseJs && window.supabaseJs.createClient) {
    return window.supabaseJs.createClient;
  }
  throw new Error(
    'Supabase client not found on window. ' +
    'Ensure <script src="/vendor/supabase.js"></script> loads before auth.js.'
  );
}

function buildClient() {
  const createClient = getCreateClient();
  const url = window.__SUPABASE_URL__ || '';
  const key = window.__SUPABASE_ANON_KEY__ || '';

  if (!url || !key) {
    console.warn('[ConnectHub] Supabase URL or Anon Key not set. Auth will not work until .env is configured.');
  }

  return createClient(url, key, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      storageKey: 'connecthub_auth'
    }
  });
}

// Lazy singleton — only created once
let _supabaseInstance = null;
function getSupabase() {
  if (!_supabaseInstance) {
    _supabaseInstance = buildClient();
  }
  return _supabaseInstance;
}

export class ConnectHubAuth {
  constructor() {
    this._supabase = getSupabase();
  }

  get supabase() { return this._supabase; }

  // Get current session
  async getSession() {
    try {
      const { data: { session } } = await this._supabase.auth.getSession();
      return session;
    } catch (err) {
      console.error('[ConnectHubAuth] getSession error:', err.message);
      return null;
    }
  }

  // Get current user
  async getUser() {
    try {
      const { data: { user } } = await this._supabase.auth.getUser();
      return user;
    } catch (err) {
      console.error('[ConnectHubAuth] getUser error:', err.message);
      return null;
    }
  }

  // Sign up via backend API
  async signup(email, password, username, fullName) {
    const res = await fetch('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, username, full_name: fullName })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Signup failed');
    return data;
  }

  // Login via backend API (gets JWT), then sets Supabase session client-side
  async login(email, password) {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Login failed');

    // Set session in Supabase client for realtime / storage access
    try {
      await this._supabase.auth.setSession({
        access_token: data.access_token,
        refresh_token: data.refresh_token
      });
    } catch (err) {
      console.warn('[ConnectHubAuth] setSession warning:', err.message);
    }

    // Persist token and profile for API calls + fast dashboard load
    localStorage.setItem('connecthub_token', data.access_token);
    localStorage.setItem('connecthub_refresh_token', data.refresh_token || '');
    localStorage.setItem('connecthub_user', JSON.stringify(data.user));
    if (data.profile) {
      localStorage.setItem('connecthub_profile', JSON.stringify(data.profile));
    }
    return data;
  }

  // Logout
  async logout() {
    const token = this.getToken();
    if (token) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      }).catch(() => {});
    }
    try {
      await this._supabase.auth.signOut();
    } catch {}
    localStorage.removeItem('connecthub_token');
    localStorage.removeItem('connecthub_refresh_token');
    localStorage.removeItem('connecthub_user');
    window.location.replace('/pages/login.html');
  }

  // Forgot password
  async forgotPassword(email) {
    const res = await fetch('/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  // Update password (after reset link)
  async updatePassword(newPassword) {
    const { error } = await this._supabase.auth.updateUser({ password: newPassword });
    if (error) throw new Error(error.message);
  }

  // Get stored access token
  getToken() {
    // First try localStorage, fallback to in-memory session
    return localStorage.getItem('connecthub_token') || null;
  }

  // Get stored user object
  getStoredUser() {
    try {
      return JSON.parse(localStorage.getItem('connecthub_user'));
    } catch {
      return null;
    }
  }

  // Authenticated API call — auto-refreshes token if needed
  async apiCall(method, path, body = null) {
    let token = this.getToken();

    // Try refreshing if no token
    if (!token) {
      const session = await this.getSession();
      token = session?.access_token;
      if (token) localStorage.setItem('connecthub_token', token);
    }

    if (!token) {
      await this.logout();
      return;
    }

    const headers = {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`
    };
    const options = { method, headers };
    if (body && method !== 'GET') options.body = JSON.stringify(body);

    const res = await fetch(`/api${path}`, options);

    // Token expired — try refresh once
    if (res.status === 401) {
      const { data: { session } } = await this._supabase.auth.refreshSession();
      if (session?.access_token) {
        localStorage.setItem('connecthub_token', session.access_token);
        // Retry once
        headers['Authorization'] = `Bearer ${session.access_token}`;
        const retry = await fetch(`/api${path}`, options);
        if (!retry.ok) { await this.logout(); return; }
        const retryData = await retry.json().catch(() => ({}));
        return retryData;
      }
      await this.logout();
      return;
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed: ${res.status}`);
    return data;
  }

  // Listen to auth state changes
  onAuthChange(callback) {
    return this._supabase.auth.onAuthStateChange(callback);
  }
}

// Also export the raw supabase instance for components that need it directly
export { getSupabase as supabase };
