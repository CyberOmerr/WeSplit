import { api, h, fmtDate } from '../api.js';
import { state, avatarEl, toast } from '../app.js';

const monthYear = ym => new Date(ym + '-01T00:00:00Z').toLocaleDateString('en-PK', { month: 'long', year: 'numeric' });

function profileCard(p, { own }) {
  const url = p.handle ? `${location.origin}/u/${p.handle}` : null;
  const copy = h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: async () => {
    try { await navigator.clipboard.writeText(url); toast('Profile link copied'); } catch { toast('Copy failed — select the link instead', 'err'); }
  } }, 'Copy link');
  return h('div', { class: 'profile-card' },
    h('div', { class: 'profile-cover' }),
    h('div', { class: 'profile-body' },
      avatarEl(p, 'avatar avatar-xl'),
      h('div', { class: 'profile-id' },
        h('div', { class: 'row', style: { gap: '8px' } }, h('h2', null, p.name), p.team ? h('span', { class: 'badge badge-ok' }, 'WeSplit team') : null,
          own && !p.profilePublic ? h('span', { class: 'badge' }, 'Private') : null),
        p.handle ? h('div', { class: 'muted' }, '@' + p.handle) : null),
      own ? h('a', { class: 'btn btn-ghost btn-sm profile-edit', href: '#/settings/profile' }, 'Edit profile') : null),
    h('div', { class: 'profile-meta' },
      p.bio ? h('p', { class: 'profile-bio' }, p.bio) : h('p', { class: 'muted' }, own ? 'You haven’t written a bio yet.' : 'No bio yet.'),
      h('div', { class: 'small muted' }, `Member since ${monthYear(p.memberSince || p.createdAt.slice(0, 7))}`),
      url ? h('div', { class: 'url-box' }, h('span', { class: 'small muted' }, 'Profile URL'), h('code', null, url), copy)
        : own ? h('div', { class: 'url-box' }, h('span', { class: 'small' }, 'Claim a custom profile URL like ', h('code', null, `${location.host}/u/your-name`)),
          h('a', { class: 'btn btn-primary btn-sm', href: '#/settings/profile' }, 'Choose URL')) : null));
}

/** #/profile — the signed-in member's own profile. */
export async function render(root) {
  const { profile } = await api('/me/profile');
  root.append(
    h('div', { class: 'page-head' }, h('h2', null, 'My profile'), h('p', null, 'This is what other members see when they open your profile link.')),
    h('div', { class: 'grid g-2-1' },
      profileCard({ ...profile, memberSince: profile.createdAt.slice(0, 7) }, { own: true }),
      h('div', { class: 'card stack', style: { gap: '12px' } },
        h('h3', { style: { margin: 0 } }, 'Visible to other members'),
        h('ul', { class: 'ticks' }, h('li', null, 'Name and photo'), h('li', null, 'Profile URL and bio'), h('li', null, 'Month you joined')),
        h('h3', { style: { margin: '8px 0 0' } }, 'Always private'),
        h('ul', { class: 'ticks off' }, h('li', null, 'Email, phone and city'), h('li', null, 'Investments, payments and rent'), h('li', null, 'Rentals, questions and meetings')),
        h('p', { class: 'small muted', style: { margin: 0 } }, profile.profilePublic ? 'Your profile is visible to signed-in members.' : 'Your profile is hidden. Only you can open it.'),
        h('p', { class: 'small muted', style: { margin: 0 } }, `Account created ${fmtDate(profile.createdAt)}`))));
}

/** #/u/<handle> — another member's public profile. */
export async function view(root, { params, setTitle }) {
  const handle = String(params[0] || '').toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9_-]{1,28}[a-z0-9])$/.test(handle)) throw new Error('That profile link is not valid.');
  let profile;
  try { ({ profile } = await api('/users/' + encodeURIComponent(handle))); }
  catch (e) {
    if (e.status !== 404) throw e;
    root.append(h('div', { class: 'card empty' }, h('h3', null, 'Profile not found'), h('p', null, 'This member doesn’t exist or keeps their profile private.'),
      h('a', { class: 'btn btn-primary', href: '#/dashboard' }, 'Back to dashboard')));
    return;
  }
  setTitle(profile.name);
  root.append(h('div', { style: { maxWidth: '720px' } }, profileCard(profile, { own: profile.isMe || state.user.handle === profile.handle })));
}
