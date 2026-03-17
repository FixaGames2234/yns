const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

const users = [
  ['admin@quizarena.local', 'Archivist Admin', true],
  ['demo@quizarena.local', 'Demo Scribe', false],
  ['rival@quizarena.local', 'Rival Prophet', false],
  ['teacher@quizarena.local', 'Class Elder', false]
].map(([email, name, admin], i) => ({
  id: `u${i+1}`,
  email,
  name,
  passwordHash: bcrypt.hashSync('demo1234', 10),
  guest: false,
  admin,
  xp: 100 + i * 50,
  rank: ['Scribe', 'Elder', 'Prophet', 'Chronicler'][i] || 'Scribe',
  avatar: `sigil-${i+1}`,
  badges: ['Psalms Scholar', 'Kings Watch'],
  stats: { wins: i, losses: 0, streak: i, soloBest: 6 + i, matches: i + 3 }
}));

const questions = require('./questions_bank.json');

const achievements = [
  { id: 'a1', name: 'Dust and Ink', text: 'Complete your first solo run.' },
  { id: 'a2', name: 'Torchbearer', text: 'Win a multiplayer duel.' },
  { id: 'a3', name: 'Chronicler', text: 'Reach a 5-answer streak.' },
  { id: 'a4', name: 'Professor\'s Approval', text: 'Complete a Professor Mode exam simulation.' }
];

fs.writeFileSync(path.join(dataDir, 'users.json'), JSON.stringify(users, null, 2));
fs.writeFileSync(path.join(dataDir, 'questions.json'), JSON.stringify(questions, null, 2));
fs.writeFileSync(path.join(dataDir, 'rooms.json'), JSON.stringify([], null, 2));
fs.writeFileSync(path.join(dataDir, 'matches.json'), JSON.stringify([], null, 2));
fs.writeFileSync(path.join(dataDir, 'achievements.json'), JSON.stringify(achievements, null, 2));
console.log(`Seeded Quiz Arena V13 Professor Mode with ${questions.length} exam-style questions`);
