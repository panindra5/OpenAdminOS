export interface PreviewUser {
  id: string;
  displayName: string;
  userPrincipalName: string;
}

export interface Review {
  id: string;
  label: string;
  description?: string;
  phrase: string;
}

export interface SimulationRun {
  id: string;
  account: string;
  finishedAt: string;
}

export interface PreviewState {
  dataFolder: string;
  users: PreviewUser[];
  runs: SimulationRun[];
}

export interface PreviewApi {
  load(): Promise<PreviewState>;
  review(userId: string): Promise<Review>;
  apply(input: { id: string; phrase: string }): Promise<PreviewState>;
  ready(): Promise<void>;
}

export type PreviewRpc = {
  bun: {
    requests: {
      load: { params: undefined; response: PreviewState };
      review: { params: string; response: Review };
      apply: { params: { id: string; phrase: string }; response: PreviewState };
      ready: { params: undefined; response: void };
    };
    messages: Record<never, never>;
  };
  webview: {
    requests: Record<never, never>;
    messages: Record<never, never>;
  };
};
