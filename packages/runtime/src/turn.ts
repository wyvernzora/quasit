import type { AgentSession } from '@earendil-works/pi-coding-agent';
import type { AssistantMessage, ToolCall } from '@earendil-works/pi-ai';
import {
  codes,
  QuasitError,
  SUBMIT,
  type Limits,
  type SessionOptions,
  type Result,
  type JsonObject,
} from '@quasit/protocol';
import { compile, feedback } from './schema.js';
import type { Turn } from './index.js';

const reminder =
  'Call submit_response alone with your final answer matching its schema. Text cannot complete this task.';
const toolResult = (text: string, terminate = false) => ({
  content: [{ type: 'text' as const, text }],
  details: null,
  terminate,
});

export async function runTurn(
  session: AgentSession,
  options: SessionOptions,
  limits: Limits,
  validators: Map<string, ReturnType<typeof compile>>,
  turn: Turn,
): Promise<Result> {
  const { agent, autoCompactionEnabled } = session;
  // Pi otherwise runs a threshold summary even after a terminating tool.
  // Re-enable preflight compaction for the next explicit prompt.
  function finish() {
    if (autoCompactionEnabled) session.setAutoCompactionEnabled(false);
  }
  const { signal, update, outputSchema } = turn;
  const validate = outputSchema && compile(outputSchema);
  const declarations = options.tools.map(({ name, description, inputSchema }) => ({
    name,
    description,
    parameters: inputSchema,
  }));
  if (outputSchema)
    declarations.push({ name: SUBMIT, description: reminder, parameters: outputSchema });
  const instructions = [
    options.instructions ?? 'Complete the requested task.',
    validate ? reminder : '',
  ]
    .join('\n')
    .trim();
  let turns = 0,
    calls = 0,
    corrections = 0,
    bytes = 0;
  let failure: QuasitError | undefined;
  let last: AssistantMessage | undefined;
  let submitted: JsonObject | undefined;
  let batch: ToolCall[] = [];
  let rejected: string | undefined;
  let streamed = 0;
  const seen = new Set<string>();

  function fail(error: QuasitError) {
    failure ??= error;
    agent.abort();
  }
  function checkFailure() {
    if (failure) throw failure;
  }
  function correct(reason: 'missing' | 'validation' | 'batch') {
    if (++corrections > limits.maxCorrections)
      fail(new QuasitError(codes.structured, 'Structured correction budget exhausted'));
    else update({ type: 'retry', reason });
  }
  function count(content: string) {
    bytes += Buffer.byteLength(content);
    if (bytes > limits.maxOutputBytes) fail(new QuasitError(codes.limit, 'Output limit exceeded'));
  }

  // message_end is awaited before Pi prepares any call. Keep the original
  // arguments, including parse failures, independently of Pi's coercive parser.
  function inspect(message: AssistantMessage) {
    last = message;
    batch = message.content.filter((block) => block.type === 'toolCall');
    rejected = undefined;
    if (!validate && !batch.length && message.stopReason === 'stop') finish();
    count(JSON.stringify(message.content));
    streamed = 0;
    calls += batch.length;
    if (calls > limits.maxToolCalls) {
      fail(new QuasitError(codes.limit, 'Tool call limit exceeded'));
      return;
    }
    if (!batch.some((call) => call.name === SUBMIT)) return;
    const [call] = batch;
    if (!validate || batch.length !== 1 || !call) {
      rejected = reminder;
      if (validate) correct('batch');
    } else if (
      call.argumentsError ||
      message.stopReason === 'length' ||
      !validate(call.arguments)
    ) {
      rejected =
        (call.argumentsError || message.stopReason === 'length'
          ? 'Malformed arguments'
          : feedback(validate)) +
        ' ' +
        reminder;
      correct('validation');
    }
  }

  const tools = declarations.map(({ name, description }) => ({
    name,
    label: name,
    description,
    parameters: { type: 'object' },
    executionMode: 'sequential' as const,
    async execute(id: string) {
      const call = batch.find((item) => item.id === id && item.name === name);
      if (failure || signal.aborted) return toolResult('Cancelled', true);
      if (rejected) throw new Error(rejected);
      if (!call || call.argumentsError || seen.has(id))
        throw new Error('Invalid or duplicate tool call');
      seen.add(id);
      if (name === SUBMIT) {
        if (!validate || batch.length !== 1 || !validate(call.arguments)) throw new Error(reminder);
        submitted = call.arguments;
        finish();
        return toolResult('Accepted', true);
      }
      const check = validators.get(name);
      if (!check?.(call.arguments)) throw new Error(check ? feedback(check) : 'Unknown tool');
      update({ type: 'tool', name, status: 'started' });
      try {
        const text = JSON.stringify(await turn.call(name, call.arguments));
        count(text);
        signal.throwIfAborted();
        update({ type: 'tool', name, status: 'finished' });
        return toolResult(text);
      } catch {
        fail(new QuasitError(codes.tool, 'Tool failed. Its outcome may be unknown.'));
        update({ type: 'tool', name, status: 'failed' });
        return toolResult('Tool failed', true);
      }
    },
  }));

  const prepare = agent.prepareRequest;
  const transform = agent.transformContext;
  // Preserve Pi's context projection and compaction. Replace the executable
  // loadout and all provider-visible system/tool declarations on every request.
  agent.prepareRequest = async (request, abort) => {
    signal.throwIfAborted();
    if (++turns > limits.maxTurns) fail(new QuasitError(codes.limit, 'Model turn limit exceeded'));
    if (failure) throw failure;
    const base = await prepare?.(request, abort);
    return { ...base, context: { ...(base?.context ?? request.context), tools } };
  };
  agent.transformContext = (messages) =>
    Promise.resolve([
      { role: 'system', content: instructions, toolsAdded: declarations, timestamp: Date.now() },
      ...messages.filter((m) => m.role !== 'system'),
    ]);
  const unsubscribe = agent.subscribe((event) => {
    if (signal.aborted || failure) return;
    if (event.type === 'message_update' && 'delta' in event.assistantMessageEvent) {
      streamed += Buffer.byteLength(event.assistantMessageEvent.delta);
      if (streamed + bytes > limits.maxOutputBytes) {
        fail(new QuasitError(codes.limit, 'Output limit exceeded'));
        return;
      }
      if (event.assistantMessageEvent.type === 'text_delta')
        update({ type: 'text', delta: event.assistantMessageEvent.delta });
    }
    if (event.type === 'message_end' && event.message.role === 'assistant') {
      inspect(event.message);
      const { input, output, cacheRead, cacheWrite } = event.message.usage;
      update({ type: 'usage', input: input + cacheRead + cacheWrite, output });
    }
  });
  const unsubscribeSession = session.subscribe((event) => {
    if (event.type === 'auto_retry_start') update({ type: 'retry', reason: 'provider' });
    if (event.type === 'compaction_start') update({ type: 'retry', reason: 'compaction' });
  });
  const abort = () => {
    void session.abort();
  };
  signal.addEventListener('abort', abort, { once: true });
  try {
    let prompt = turn.prompt;
    for (;;) {
      signal.throwIfAborted();
      await session.prompt(prompt, { expandPromptTemplates: false });
      signal.throwIfAborted();
      checkFailure();
      if (submitted) return { type: 'structured', output: submitted };
      if (last?.stopReason !== 'stop')
        throw new QuasitError(codes.provider, 'Model did not complete the turn');
      if (!validate)
        return {
          type: 'text',
          text: last.content
            .filter((c) => c.type === 'text')
            .map((c) => c.text)
            .join(''),
        };
      correct('missing');
      checkFailure();
      prompt = reminder;
    }
  } catch (error) {
    signal.throwIfAborted();
    throw (
      failure ??
      (error instanceof QuasitError
        ? error
        : new QuasitError(codes.provider, 'Model request failed'))
    );
  } finally {
    signal.removeEventListener('abort', abort);
    unsubscribe();
    unsubscribeSession();
    if (session.autoCompactionEnabled !== autoCompactionEnabled)
      session.setAutoCompactionEnabled(autoCompactionEnabled);
    if (prepare) agent.prepareRequest = prepare;
    if (transform) agent.transformContext = transform;
  }
}
