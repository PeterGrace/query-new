import { useCallback, useEffect, useRef, useState } from 'react';
import SpeechRecognition, { useSpeechRecognition } from 'react-speech-recognition';

interface UseSpeechInputOptions {
  onAppend: (text: string) => void;
}

export function useSpeechInput({ onAppend }: UseSpeechInputOptions) {
  const [isRecording, setIsRecording] = useState(false);
  const baseInputRef = useRef('');

  const {
    interimTranscript,
    finalTranscript,
    resetTranscript,
    browserSupportsSpeechRecognition,
    listening,
  } = useSpeechRecognition();

  const stopRecording = useCallback(() => {
    SpeechRecognition.stopListening();
    setIsRecording(false);
    if (finalTranscript.trim()) {
      const separator = baseInputRef.current.endsWith(' ') || baseInputRef.current === '' ? '' : ' ';
      onAppend(separator + finalTranscript.trim());
    }
    resetTranscript();
  }, [finalTranscript, onAppend, resetTranscript]);

  const startRecording = useCallback((currentInput: string) => {
    baseInputRef.current = currentInput;
    resetTranscript();
    setIsRecording(true);
    SpeechRecognition.startListening({ continuous: true, interimResults: true });
  }, [resetTranscript]);

  const toggleRecording = useCallback((currentInput: string) => {
    if (isRecording) stopRecording();
    else startRecording(currentInput);
  }, [isRecording, startRecording, stopRecording]);

  // Handle unexpected stop (e.g., permission denied, browser auto-stop).
  // Use a ref to access stopRecording without it being a useEffect dep that re-runs on every render.
  const stopRecordingRef = useRef(stopRecording);
  stopRecordingRef.current = stopRecording;
  useEffect(() => {
    if (isRecording && !listening) stopRecordingRef.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRecording, listening]);

  // Cleanup on unmount
  useEffect(() => {
    return () => { SpeechRecognition.stopListening(); };
  }, []);

  return {
    isRecording,
    interimTranscript,
    toggleRecording,
    stopRecording,
    browserSupportsSpeechRecognition,
  };
}
