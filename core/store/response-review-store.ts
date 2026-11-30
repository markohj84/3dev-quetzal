import { db } from './db.ts';
import type { ReviewStore, StoredSample } from '../review/response-review.ts';

export function responseReviewStore(clientId: string, sampleId: string): ReviewStore {
  const table = () => db().from('response_review_samples');
  return {
    async read() {
      const {data, error} = await table().select('sample_id,business,published,cases,decisions,revision')
        .eq('client_id', clientId).eq('sample_id', sampleId).maybeSingle();
      if (error) throw error;
      return data as StoredSample | null;
    },
    async save(revision, decisions) {
      const {data, error} = await table().update({decisions, revision:revision + 1})
        .eq('client_id', clientId).eq('sample_id', sampleId).eq('revision', revision).select('revision').maybeSingle();
      if (error) throw error;
      return data !== null;
    },
  };
}
