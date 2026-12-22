"""Bounded keyword retrieval plus opt-in ephemeral embeddings. No indexing at startup."""
import math
import re


class Retriever:
    def __init__(self, embed=None):
        self.embed = embed

    def retrieve(self, query, documents):
        # Bound external sends and graph context independently of platform body limits.
        docs, budget = [], 12000
        for doc in documents[:50]:
            size = len(doc["title"]) + len(doc["content"])
            if size <= budget:
                docs.append(doc)
                budget -= size
        if not docs:
            return []
        words = set(re.findall(r"\w+", query.casefold()))
        scores = [float(len(words & set(re.findall(r"\w+", (d["title"] + " " + d["content"]).casefold())))) for d in docs]
        if self.embed is not None:
            vectors = self.embed([query] + [d["title"] + "\n" + d["content"] for d in docs])
            if len(vectors) != len(docs) + 1 or not vectors[0] or len(vectors[0]) > 4096:
                raise ValueError("Invalid embeddings")
            def cosine(a, b):
                if len(a) != len(b) or not all(math.isfinite(x) for x in a + b):
                    raise ValueError("Invalid embeddings")
                norm = math.sqrt(sum(x*x for x in a) * sum(x*x for x in b))
                return sum(x*y for x, y in zip(a, b)) / norm if norm else 0
            scores = [s + max(0, cosine(vectors[0], v)) for s, v in zip(scores, vectors[1:])]
        ranked = sorted(zip(scores, docs), key=lambda pair: pair[0], reverse=True)
        return [doc for score, doc in ranked[:3] if score > 0]
