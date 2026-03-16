const PROMPTS = [
  "Would you rather fight 100 duck-sized horses or 1 horse-sized duck?",
  "If you could only eat one food for the rest of your life, what would it be?",
  "What's the most useless superpower you'd actually want?",
  "If your life was a movie genre right now, what would it be?",
  "Hot take: what's a popular opinion you strongly disagree with?",
  "What's something you believed as a kid that's embarrassingly wrong?",
  "If aliens landed today, what's the first human thing you'd show them?",
  "What skill do you have that would be useless in an apocalypse?",
  "Describe your personality using only breakfast foods.",
  "What's the worst advice you've ever actually followed?",
  "If you had to live in a video game world, which one?",
  "What's a hill you're willing to die on today?",
  "If your phone could talk, what's the most embarrassing thing it would say?",
  "What's something you're weirdly competitive about?",
  "Rate your current vibe: 1 = potato, 10 = chaotic energy.",
  "What's the most niche thing you're an expert in?",
  "If you had to wear a warning label, what would it say?",
  "What fictional character do you share the most DNA with?",
  "What's the strangest thing you've Googled this week?",
  "If your personality was a weather pattern, describe it.",
  "What's something everyone seems to love that you genuinely don't get?",
  "Confess: what's a movie/show everyone loves that you've never seen?",
  "What would your villain origin story be?",
  "If you had to start a cult, what would it be about?",
  "What's the most chaotic energy activity you do regularly?"
];

function getRandomPrompt() {
  return PROMPTS[Math.floor(Math.random() * PROMPTS.length)];
}

module.exports = { getRandomPrompt };
