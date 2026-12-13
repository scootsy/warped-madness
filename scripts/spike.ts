// M0 spike: run with `npm run spike` to check Apple Music search (including explicit versions)
// and the popularity sources against the brief's test list. Uses a throwaway database.
import { openDb } from '../src/server/db';
import { searchSongs } from '../src/server/apple';
import { availableSources, fetchMissing, storedValues } from '../src/server/popularity';

const db = openDb('', ':memory:');
const tests = [
  { q: 'Until the Day I Die Story of the Year', title: 'Until the Day I Die', artist: 'Story of the Year' },
  { q: "Cute Without the E Taking Back Sunday", title: "Cute Without the 'E' (Cut from the Team)", artist: 'Taking Back Sunday' },
  { q: 'Welcome to My Life Simple Plan', title: 'Welcome to My Life', artist: 'Simple Plan' },
  { q: 'Smile in Your Sleep Silverstein', title: 'Smile in Your Sleep', artist: 'Silverstein' },
  // Explicit check: Apple's search only returns the clean edit of this one.
  { q: 'Dead! My Chemical Romance', title: 'Dead!', artist: 'My Chemical Romance', wantExplicit: true },
  { q: "I'm Not Okay My Chemical Romance", title: "I'm Not Okay (I Promise)", artist: 'My Chemical Romance', wantExplicit: true },
];

console.log(`Popularity sources available: ${availableSources().join(', ')}\n`);
let failures = 0;
for (const t of tests) {
  const results = await searchSongs(db, t.q);
  const top = results.slice(0, 5);
  const hit = results.find((r) => r.artist === t.artist && r.title.toLowerCase().startsWith(t.title.toLowerCase().slice(0, 10)) && (!t.wantExplicit || r.explicit === 'explicit'));
  console.log(`${hit ? 'PASS' : 'FAIL'}  “${t.q}”`);
  for (const r of top) console.log(`      ${r.explicit === 'explicit' ? '[E]' : r.explicit === 'clean' ? '[C]' : '   '} ${r.title} — ${r.artist} · ${r.album} (${r.year}) ${r.tags.join(', ')}${r.recovered ? ' ← recovered explicit' : ''}`);
  if (!hit) failures++;
  else {
    await fetchMissing(db, hit);
    const vals = storedValues(db, [hit.appleId]).get(hit.appleId) ?? [];
    console.log(`      numbers: ${vals.map((v) => `${v.label} [${v.matchTitle}]`).join(' | ') || 'none'}`);
  }
  console.log();
}
console.log(failures ? `${failures} checks failed` : 'All checks passed');
process.exit(failures ? 1 : 0);
