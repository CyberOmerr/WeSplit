// Brand page: click a colour swatch to copy its hex
const toast = document.getElementById('b-toast');
let t;
const say = msg => { toast.textContent = msg; toast.classList.add('on'); clearTimeout(t); t = setTimeout(() => toast.classList.remove('on'), 1600); };
document.querySelectorAll('.sw[data-hex]').forEach(b => {
  b.setAttribute('aria-label', `${b.querySelector('.sw-name').textContent} ${b.dataset.hex}, copy hex`);
  b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(b.dataset.hex); say(`Copied ${b.dataset.hex}`); }
    catch { say(b.dataset.hex); }
  });
});
