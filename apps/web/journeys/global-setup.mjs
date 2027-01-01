import { startStack } from './stack.mjs';

export default async function setup() {
  const { stop } = await startStack();
  return stop;
}
