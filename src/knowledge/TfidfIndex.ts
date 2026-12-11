// SCALE Engine — Inverted-Index TF-IDF Search (CJK + ASCII)

export interface TfidfSearchResult {
  id: string
  score: number
}

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could',
  'should', 'may', 'might', 'shall', 'can', 'need', 'dare', 'ought',
  'and', 'or', 'but', 'if', 'then', 'else', 'when', 'at', 'from',
  'by', 'for', 'with', 'about', 'against', 'between', 'through',
  'during', 'before', 'after', 'above', 'below', 'to',
  'up', 'down', 'in', 'out', 'on', 'off', 'over', 'under',
  'again', 'further', 'once', 'here', 'there',
  'where', 'why', 'how', 'all', 'both', 'each', 'few', 'more',
  'most', 'other', 'some', 'such', 'no', 'nor', 'not', 'only',
  'own', 'same', 'so', 'than', 'too', 'very', 'just',
  'don', 'now',
  '的', '了', '在', '是', '我', '有', '和', '就', '不', '人', '都',
  '一', '一个', '上', '也', '很', '到', '说', '要', '去', '你',
  '会', '着', '没有', '看', '好', '自己', '这',
])

export function tokenizeForSearch(text: string): string[] {
  const rawTokens = text
    .toLowerCase()
    .split(/[^a-z0-9\u3400-\u9fff]+/u)
    .filter(token => token && !STOP_WORDS.has(token))

  const tokens: string[] = []
  for (const token of rawTokens) {
    if (/[\u3400-\u9fff]/u.test(token)) {
      const chars: string[] = []
      for (const ch of token) {
        if (/[\u3400-\u9fff]/u.test(ch)) {
          chars.push(ch)
          tokens.push(ch)
        }
      }
      for (let i = 0; i < chars.length - 1; i += 1) {
        tokens.push(chars[i]! + chars[i + 1]!)
      }
    } else if (token.length >= 2) {
      tokens.push(token)
    }
  }
  return tokens
}

export class TfidfIndex {
  private docTermFreqs: Map<string, Map<string, number>> = new Map()
  private docLengths: Map<string, number> = new Map()
  private docNorms: Map<string, number> = new Map()
  // Inverted index: term -> (docId -> tf)
  private postings: Map<string, Map<string, number>> = new Map()
  private docCount = 0

  upsert(id: string, text: string): void {
    if (this.docTermFreqs.has(id)) {
      this.remove(id)
    }

    const terms = tokenizeForSearch(text)
    const len = Math.max(1, terms.length)
    const tfMap = new Map<string, number>()
    for (const term of terms) {
      tfMap.set(term, (tfMap.get(term) ?? 0) + 1)
    }

    this.docTermFreqs.set(id, tfMap)
    this.docLengths.set(id, len)
    this.docCount += 1

    for (const [term, count] of tfMap) {
      let bucket = this.postings.get(term)
      if (!bucket) {
        bucket = new Map()
        this.postings.set(term, bucket)
      }
      bucket.set(id, count / len)
    }
    // Invalidate cached norm lazily (computed on demand per candidate)
    this.docNorms.delete(id)
  }

  remove(id: string): void {
    const tfMap = this.docTermFreqs.get(id)
    if (!tfMap) return

    for (const term of tfMap.keys()) {
      const bucket = this.postings.get(term)
      if (!bucket) continue
      bucket.delete(id)
      if (bucket.size === 0) this.postings.delete(term)
    }

    this.docTermFreqs.delete(id)
    this.docLengths.delete(id)
    this.docNorms.delete(id)
    this.docCount -= 1
  }

  search(query: string, topK: number): TfidfSearchResult[] {
    if (this.docCount === 0 || topK <= 0) return []

    const queryTerms = tokenizeForSearch(query)
    if (queryTerms.length === 0) return []

    const queryTf = new Map<string, number>()
    for (const term of queryTerms) {
      queryTf.set(term, (queryTf.get(term) ?? 0) + 1)
    }

    const queryWeights = new Map<string, number>()
    let queryMagSq = 0
    for (const [term, count] of queryTf) {
      const df = this.postings.get(term)?.size ?? 0
      if (df === 0) continue
      const idf = Math.log((this.docCount + 1) / (df + 0.5)) + 0.1
      const w = (count / queryTerms.length) * idf
      if (w > 0) {
        queryWeights.set(term, w)
        queryMagSq += w * w
      }
    }
    if (queryWeights.size === 0 || queryMagSq === 0) return []
    const queryMag = Math.sqrt(queryMagSq)

    // Accumulate dot products ONLY across documents present in matching posting lists
    const dotProducts = new Map<string, number>()
    for (const [term, qWeight] of queryWeights) {
      const bucket = this.postings.get(term)
      if (!bucket) continue
      const df = bucket.size
      const idf = Math.log((this.docCount + 1) / (df + 0.5)) + 0.1
      for (const [docId, docTf] of bucket) {
        dotProducts.set(docId, (dotProducts.get(docId) ?? 0) + qWeight * (docTf * idf))
      }
    }

    const results: TfidfSearchResult[] = []
    for (const [docId, dot] of dotProducts) {
      const docMag = this.getDocNorm(docId)
      if (docMag <= 0) continue
      const score = Math.min(1, Math.max(0, dot / (queryMag * docMag)))
      if (score > 0) results.push({ id: docId, score })
    }

    results.sort((a, b) => b.score - a.score)
    return results.slice(0, topK)
  }

  buildFromRows(rows: Array<{ id: string; title: string; tags: string; content_ref: string }>): void {
    this.clear()
    for (const row of rows) {
      const text = [row.title, row.tags, row.content_ref].filter(Boolean).join(' ')
      this.upsert(row.id, text)
    }
  }

  clear(): void {
    this.docTermFreqs.clear()
    this.docLengths.clear()
    this.docNorms.clear()
    this.postings.clear()
    this.docCount = 0
  }

  get size(): number {
    return this.docCount
  }

  private getDocNorm(docId: string): number {
    const tfMap = this.docTermFreqs.get(docId)
    const len = this.docLengths.get(docId) ?? 1
    if (!tfMap) return 0
    let sumSq = 0
    for (const [term, count] of tfMap) {
      const df = this.postings.get(term)?.size ?? 1
      const idf = Math.log((this.docCount + 1) / (df + 0.5)) + 0.1
      const w = (count / len) * idf
      sumSq += w * w
    }
    return Math.sqrt(sumSq)
  }
}
