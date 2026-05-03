export interface TTSSettings {
  temperature: number;
  length_penalty: number;
  repetition_penalty: number;
  top_k: number;
  top_p: number;
  speed: number;
  enable_text_splitting: boolean;
}

export interface Generation {
  id: string;
  text: string;
  speaker: string;
  language: string;
  blobUrl: string;
  duration: number;
  startTime: number;
  endTime: number;
  enabled: boolean;
  timestamp: number;
}
