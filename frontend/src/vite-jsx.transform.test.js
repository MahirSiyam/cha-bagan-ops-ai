import { describe, expect, it } from 'vitest';
import { HomePage } from './features/home/HomePage.js';

describe('Vite JSX in .js files', () => {
  it('loads a component module that contains JSX', () => {
    expect(typeof HomePage).toBe('function');
  });
});
