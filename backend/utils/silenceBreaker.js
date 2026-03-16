const PROMPTS = [
  "Would you rather fight 100 duck-sized horses or 1 horse-sized duck?",
  "If your life was a movie genre right now, what would it be?",
  "Hot take: what's a popular opinion you strongly disagree with?",
  "What skill do you have that would be totally useless in an apocalypse?",
  "Describe your personality using only breakfast foods.",
  "If you had to wear a warning label, what would it say?",
  "What fictional character do you share the most DNA with?",
  "What's the most niche thing you're an expert in?",
  "If your personality was a weather pattern, describe it.",
  "Confess: what's a movie everyone loves that you've never seen?",
  "What would your villain origin story be?",
  "What's something everyone loves that you genuinely don't get?",
  "If you had to start a cult, what would it be about?",
  "Rate your current vibe: 1 = potato, 10 = chaotic energy.",
  "What's the most chaotic energy activity you do regularly?",
  "If you could only eat one food forever, what would it be?",
  "What's the worst advice you've ever actually followed?",
  "If aliens landed today, what's the first human thing you'd show them?",
  "What's something you believed as a kid that's embarrassingly wrong?",
  "If your phone could talk, what's the most embarrassing thing it'd say?"
];

function getRandomPrompt() {
  return PROMPTS[Math.floor(Math.random() * PROMPTS.length)];
}
module.exports = { getRandomPrompt };
