#!/usr/bin/env node
import { run } from "./selection.mjs";

// Keep the semantic baseline. Lexical overlap alone misses obvious matches
// such as "add two numbers" for get-sum.
async function semanticSearch(library, embed) {
  const vectors = async input => {
    const { data } = await embed(input);
    if (data.length !== input.length) throw new Error("Missing embeddings");
    return data.sort((a, b) => a.index - b.index).map(({ embedding }) => {
      const norm = Math.hypot(...embedding);
      if (!Number.isFinite(norm) || norm === 0) throw new Error("Invalid embedding");
      return embedding.map(value => value / norm);
    });
  };
  const index = [];
  for (let begin = 0; begin < library.length; begin += 32) {
    index.push(...await vectors(library.slice(begin, begin + 32).map(tool => tool.name + ": " + tool.description)));
  }
  const cache = new Map();
  return async query => {
    if (!cache.has(query)) {
      const [vector] = await vectors([query]);
      const ranked = library.map((tool, i) => {
        if (vector.length !== index[i].length) throw new Error("Embedding dimension changed");
        return { tool, score: index[i].reduce((sum, component, j) => sum + component * vector[j], 0) };
      });
      cache.set(query, ranked.sort((a, b) => b.score - a.score).slice(0, 5).map(row => row.tool));
    }
    return cache.get(query);
  };
}

await run("head-to-head", ["small", "large"].flatMap(scale =>
  ["classic", "toolSearch", "hub"].map(mode => [mode, scale])), semanticSearch);
