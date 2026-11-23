import { executeProcessingRequest } from './processingTasks';
import type { ProcessingRequest, ProcessingResponse } from './processingProtocol';

const send = (response: ProcessingResponse) => self.postMessage(response);

self.onmessage = async (event: MessageEvent<ProcessingRequest>) => {
  const request = event.data;
  try {
    send({ kind: 'result', value: await executeProcessingRequest(
      request, (percent) => send({ kind: 'progress', percent }), (message) => send({ kind: 'status', message }),
    ) });
  } catch (error) {
    send({
      kind: 'error',
      name: error instanceof Error ? error.name : 'Error',
      message: error instanceof Error ? error.message : 'Solution processing failed.',
    });
  }
};
