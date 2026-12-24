import { create } from 'zustand';

export type SaveFeedback = { ownerId: string; clientId: string; status: 'saved' | 'queued' | 'retry'; type: 'income' | 'expense' };
export const useSaveFeedbackStore = create<{ feedback: SaveFeedback | null; show: (feedback: SaveFeedback) => void; dismiss: () => void }>(set => ({
  feedback: null,
  show: feedback => set({ feedback }),
  dismiss: () => set({ feedback: null }),
}));
