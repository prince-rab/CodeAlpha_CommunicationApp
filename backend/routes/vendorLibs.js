/**
 * ConnectHub — Vendor Library Routes
 * Wraps the Supabase UMD bundle so it is accessible as window.supabase
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const router = express.Router();

const SUPABASE_UMD = path.join(
  __dirname, '../../node_modules/@supabase/supabase-js/dist/umd/supabase.js'
);

let _cachedBundle = null;

function getBundle() {
  if (_cachedBundle) return _cachedBundle;

  if (!fs.existsSync(SUPABASE_UMD)) {
    return null;
  }

  const raw = fs.readFileSync(SUPABASE_UMD, 'utf8');

  // The UMD file starts with: var supabase=(function(...){...})
  // We need to assign that to window.supabase so browser code can access it.
  // Wrap it: capture the returned value and assign to window.supabase
  _cachedBundle = `
(function(global){
  // Execute the Supabase UMD module and capture its export
  var moduleExports = (function() {
    // The UMD bundle assigns to a local var; we re-execute it capturing the return
    ${raw}
    // After execution, the local 'supabase' variable holds the exports
    // (the UMD wraps everything and returns the object via the IIFE)
    return typeof supabase !== 'undefined' ? supabase : null;
  })();

  if (moduleExports && moduleExports.createClient) {
    global.supabase = moduleExports;
  } else {
    // Fallback: try reading from the global that the UMD might have set
    // Some UMD builds assign directly to global.supabase
    if (!global.supabase) {
      console.warn('[ConnectHub] Supabase UMD bundle did not expose createClient on window.supabase');
    }
  }
})(typeof window !== 'undefined' ? window : typeof global !== 'undefined' ? global : this);
`;
  return _cachedBundle;
}

router.get('/supabase.js', (req, res) => {
  const bundle = getBundle();

  if (!bundle) {
    // Redirect to CDN as absolute fallback
    return res.redirect(302,
      'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js'
    );
  }

  res.set('Content-Type', 'application/javascript; charset=utf-8');
  res.set('Cache-Control', 'public, max-age=3600');
  res.send(bundle);
});

module.exports = router;
