import { finishSocial } from './clerk-login.js';

finishSocial().catch(e => {
  document.getElementById('sso-msg').textContent = e.message || 'Sign-in could not be completed. Please try again.';
  document.getElementById('sso-back').classList.remove('hidden');
});
