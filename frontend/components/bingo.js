/**
 * Call Bingo - meeting clichés bingo card
 */

const BINGO_PHRASES = [
  "Can you hear me?", "You're on mute", "Sorry, go ahead",
  "Quick question", "Moving forward", "Let's circle back",
  "At the end of the day", "Ping me later", "FREE SPACE",
  "Take this offline", "Synergy", "Deep dive",
  "Bandwidth", "Touching base", "Game changer",
  "Value add", "Low hanging fruit", "Boil the ocean",
  "Think outside the box", "Action item", "Pivot",
  "Bio break", "Can everyone see my screen?", "Sorry my dog",
  "The WiFi is bad", "Does that make sense?", "Going forward"
];

let bingoCard = [];
let markedCells = new Set();
let bingoWon = false;

function initBingo() {
  const shuffled = [...BINGO_PHRASES].sort(() => Math.random() - 0.5);
  bingoCard = shuffled.slice(0, 25);
  bingoCard[12] = 'FREE SPACE'; // Center free space

  markedCells.clear();
  markedCells.add(12); // Free space pre-marked
  bingoWon = false;

  renderBingo();
}

function renderBingo() {
  const grid = document.getElementById('bingo-grid');
  if (!grid) return;
  grid.innerHTML = '';

  bingoCard.forEach((phrase, i) => {
    const cell = document.createElement('div');
    cell.className = 'bingo-cell';
    if (phrase === 'FREE SPACE') cell.classList.add('free');
    if (markedCells.has(i)) cell.classList.add('marked');
    cell.textContent = phrase;
    cell.onclick = () => markCell(i, phrase);
    grid.appendChild(cell);
  });

  updateBingoStatus();
}

function markCell(index, phrase) {
  if (bingoWon) return;
  if (phrase === 'FREE SPACE') return;

  markedCells.add(index);
  renderBingo();

  // Notify room
  if (window.state && window.state.socket) {
    window.state.socket.emit('bingo:mark', { phrase });
  }

  checkBingo();
}

function checkBingo() {
  // Check rows, columns, diagonals
  const lines = [
    [0,1,2,3,4],[5,6,7,8,9],[10,11,12,13,14],[15,16,17,18,19],[20,21,22,23,24], // rows
    [0,5,10,15,20],[1,6,11,16,21],[2,7,12,17,22],[3,8,13,18,23],[4,9,14,19,24], // cols
    [0,6,12,18,24],[4,8,12,16,20] // diagonals
  ];

  for (const line of lines) {
    if (line.every(i => markedCells.has(i))) {
      bingoWon = true;
      if (window.state && window.state.socket) {
        window.state.socket.emit('bingo:winner');
      }
      document.getElementById('win-message').textContent = 'You got BINGO! 🎉';
      document.getElementById('win-overlay').style.display = 'flex';
      break;
    }
  }
}

function updateBingoStatus() {
  const status = document.getElementById('bingo-status');
  if (!status) return;
  const count = markedCells.size - 1; // subtract free space
  status.textContent = bingoWon ? '🎉 BINGO!' : `${count} / 24 marked`;
}

// Auto-init when DOM ready
window.addEventListener('DOMContentLoaded', () => {
  // Init bingo when bingo tab is first opened
  const bingoTab = document.querySelector('[data-tab="bingo"]');
  if (bingoTab) {
    bingoTab.addEventListener('click', () => {
      if (bingoCard.length === 0) initBingo();
    });
  }
});

window.initBingo = initBingo;
