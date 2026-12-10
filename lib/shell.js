export function shq(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

/** Push the checkout to the Spark through rsync (same host it will run on). */
