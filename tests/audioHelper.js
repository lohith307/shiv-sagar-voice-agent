/**
 * audioHelper.js — Helper to generate minimal valid PCM WAV buffers for audio tests
 */

'use strict';

/**
 * Generate a valid 16kHz 16-bit mono WAV buffer.
 * @param {number} durationSec
 * @param {number} frequencyHz  (0 for silence)
 * @returns {Buffer}
 */
function generateWavBuffer(durationSec = 1, frequencyHz = 440) {
  const sampleRate = 16000;
  const numSamples = Math.floor(sampleRate * durationSec);
  const dataSize = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataSize);

  // RIFF identifier
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);

  // "fmt " chunk
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);          // Subchunk1Size (16 for PCM)
  buffer.writeUInt16LE(1, 20);           // AudioFormat (1 for PCM)
  buffer.writeUInt16LE(1, 22);           // NumChannels (1 mono)
  buffer.writeUInt32LE(sampleRate, 24);  // SampleRate
  buffer.writeUInt32LE(sampleRate * 2, 28); // ByteRate (SampleRate * NumChannels * BitsPerSample/8)
  buffer.writeUInt16LE(2, 32);           // BlockAlign (NumChannels * BitsPerSample/8)
  buffer.writeUInt16LE(16, 34);          // BitsPerSample (16 bits)

  // "data" chunk
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  // Write samples
  for (let i = 0; i < numSamples; i++) {
    let sample = 0;
    if (frequencyHz > 0) {
      sample = Math.sin((2 * Math.PI * frequencyHz * i) / sampleRate) * 0.5 * 32767;
    }
    buffer.writeInt16LE(Math.floor(sample), 44 + i * 2);
  }

  return buffer;
}

module.exports = { generateWavBuffer };

