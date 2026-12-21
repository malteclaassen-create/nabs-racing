// A move the player can fix (not a word, not their turn): sent back as a 400
// with the message shown as is.
export class GameError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
