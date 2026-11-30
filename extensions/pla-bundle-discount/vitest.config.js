export default {
  test: {
    // Each wasm test file rebuilds the function; cargo writes the wasm, then the CLI patches it in place. Parallel files race.
    fileParallelism: false,
    forceRerunTriggers: [
      '**/tests/fixtures/**',
      '**/src/**',
      '**/Cargo.toml',
    ],
  },
};
