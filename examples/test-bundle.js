// This is a test bundle file for analysis
import { something } from 'some-library';
import { unused } from 'another-library'; // unused

function processData(data) {
  console.log('Processing:', data);
  return data.map(item => item * 2);
}

function unusedFunction() {
  // This function is never called
  return 'hello';
}

export default processData;

// Add some more content to make it "large"
const data = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const result = processData(data);
console.log('Result:', result);

// Simulate a larger bundle
for (let i = 0; i < 100; i++) {
  console.log(`Iteration ${i}`);
}
