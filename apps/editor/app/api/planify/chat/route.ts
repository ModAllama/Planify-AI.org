
import { ZoneNode } from '@pascal-app/core/schema'
import {
  planifyPlugin,
  CreateGulfRoomInputSchema,
  type CreateGulfRoomInput,
} from '@planify/plugin'

import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getSceneOperations } from '@/lib/scene-store-server'

// ============================================================
// 1. Runtime configuration
// ============================================================

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const GEMINI_MODEL =
  process.env.GEMINI_MODEL || 'gemini-3.8-flash'

const GEMINI_API_URL =
  `https://generativelanguage.googleapis.com/v1beta/models/` +
  `${encodeURIComponent(GEMINI_MODEL)}:generateContent`

const GEMINI_TIMEOUT_MS = 60_000
const MAX_TOOL_CALLS = 5

// ============================================================
// 2. Request contract
// ============================================================

const chatRequestSchema = z.object({
  conversationId: z.string().min(1).max(200).optional(),

  sceneId: z.string().min(1).max(200),

  message: z.string().trim().min(1).max(2000),

  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(4000),
      }),
    )
    .max(20)
    .optional()
    .default([]),
})

// ============================================================
// 3. Types
// ============================================================

interface GeminiFunctionCall {
  name: string
  args?: Record<string, unknown>
  id?: string
}

interface GeminiPart {
  text?: string
  functionCall?: GeminiFunctionCall
  [key: string]: unknown
}

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      role?: string
      parts?: GeminiPart[]
    }
    finishReason?: string
  }>

  error?: {
    code?: number
    message?: string
    status?: string
  }
}

interface ToolExecutionRecord {
  tool: string
  status: 'success' | 'error'
  details?: Record<string, unknown>
}

interface PendingToolExecution {
  call: GeminiFunctionCall
  status: 'success' | 'error'
  details: Record<string, unknown>
}

interface SceneGraph {
  nodes: Record<string, Record<string, unknown>>
  rootNodeIds: string[]
  [key: string]: unknown
}

// ============================================================
// 4. Gemini function declaration
// ============================================================

const CREATE_GULF_ROOM_DECLARATION = {
  name: 'create_gulf_room',

  description:
    'Create a Gulf architectural room or zone on the active floor. ' +
    'Supported categories include mens_majlis, womens_majlis, guard_room, ' +
    'nanny_room, lightwell, living_hall, kitchen and master_bedroom. ' +
    'Coordinates and dimensions are in meters. ' +
    'This tool creates a ZoneNode only, not walls, doors or windows.',

  parameters: {
    type: 'OBJECT',

    properties: {
      spaceUse: {
        type: 'STRING',
        enum: [
          'mens_majlis',
          'womens_majlis',
          'guard_room',
          'nanny_room',
          'lightwell',
          'living_hall',
          'kitchen',
          'master_bedroom',
        ],
        description: 'The architectural room category.',
      },

      x: {
        type: 'NUMBER',
        description: 'Starting X coordinate in meters. Defaults to 0.',
      },

      z: {
        type: 'NUMBER',
        description: 'Starting Z coordinate in meters. Defaults to 0.',
      },

      width: {
        type: 'NUMBER',
        description: 'Room width in meters. Optional; uses preset default.',
      },

      depth: {
        type: 'NUMBER',
        description: 'Room depth in meters. Optional; uses preset default.',
      },

      privacy: {
        type: 'STRING',
        enum: ['public', 'semi_private', 'private', 'service'],
        description: 'Optional privacy classification.',
      },

      regulatoryRole: {
        type: 'STRING',
        enum: ['plot', 'main_building', 'annex', 'lightwell'],
        description: 'Optional project classification.',
      },

      customLabel: {
        type: 'STRING',
        description: 'Optional custom room name in Arabic or English.',
      },
    },

    required: ['spaceUse'],
  },
}

// ============================================================
// 5. Error helpers
// ============================================================

function getErrorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'An unexpected error occurred.'
}

function getErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') {
    return undefined
  }

  const candidate = error as {
    code?: unknown
    cause?: unknown
  }

  if (typeof candidate.code === 'string') {
    return candidate.code
  }

  return getErrorCode(candidate.cause)
}

function isTimeoutError(error: unknown): boolean {
  const code = getErrorCode(error)
  const message = getErrorMessage(error).toLowerCase()

  return (
    code === 'UND_ERR_HEADERS_TIMEOUT' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    code === 'UND_ERR_BODY_TIMEOUT' ||
    message.includes('timeout') ||
    message.includes('timed out') ||
    (error instanceof Error && error.name === 'TimeoutError')
  )
}

// ============================================================
// 6. Gemini API
// ============================================================

async function callGemini(
  apiKey: string,
  contents: unknown[],
  systemPrompt: string,
): Promise<GeminiResponse> {
  const startedAt = Date.now()

  const body = {
    systemInstruction: {
      parts: [{ text: systemPrompt }],
    },

    contents,

    tools: [
      {
        functionDeclarations: [
          CREATE_GULF_ROOM_DECLARATION,
        ],
      },
    ],

    toolConfig: {
      functionCallingConfig: {
        mode: 'AUTO',
      },
    },

    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: 1024,
    },
  }

  console.info('[Planify] Gemini request started', {
    model: GEMINI_MODEL,
    contentsCount: contents.length,
  })

  let response: Response

  try {
    response = await fetch(GEMINI_API_URL, {
      method: 'POST',

      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },

      body: JSON.stringify(body),

      cache: 'no-store',

      signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
    })
  } catch (error) {
    console.error('[Planify] Gemini transport failed', {
      durationMs: Date.now() - startedAt,
      code: getErrorCode(error),
      message: getErrorMessage(error),
    })

    throw error
  }

  const responseText = await response.text()

  let data: GeminiResponse

  try {
    data = JSON.parse(responseText) as GeminiResponse
  } catch {
    throw new Error(
      `Gemini returned invalid JSON. HTTP ${response.status}.`,
    )
  }

  if (!response.ok) {
    console.error('[Planify] Gemini API returned an error', {
      status: response.status,
      error: data.error,
    })

    throw new Error(
      data.error?.message ||
        `Gemini API error: HTTP ${response.status}`,
    )
  }

  const parts = data.candidates?.[0]?.content?.parts ?? []

  console.info('[Planify] Gemini response received', {
    durationMs: Date.now() - startedAt,
    finishReason: data.candidates?.[0]?.finishReason,
    functionCalls: parts
      .filter((part) => part.functionCall)
      .map((part) => part.functionCall?.name),
    hasText: parts.some((part) => Boolean(part.text)),
  })

  return data
}

// ============================================================
// 7. Scene graph validation
// ============================================================

function cloneAndValidateGraph(rawGraph: unknown): SceneGraph {
  if (!rawGraph || typeof rawGraph !== 'object') {
    throw new Error('Invalid scene graph.')
  }

  const graph = structuredClone(rawGraph) as SceneGraph

  if (
    !graph.nodes ||
    typeof graph.nodes !== 'object' ||
    Array.isArray(graph.nodes)
  ) {
    throw new Error(
      'Scene graph does not contain a valid nodes object.',
    )
  }

  if (!Array.isArray(graph.rootNodeIds)) {
    throw new Error(
      'Scene graph does not contain valid rootNodeIds.',
    )
  }

  return graph
}

// ============================================================
// 8. Scene context
// ============================================================

function getSceneContext(graph: SceneGraph) {
  const nodes = Object.values(graph.nodes)

  const levels = nodes
    .filter((node) => node.type === 'level')
    .map((node) => ({
      id: node.id,
      name: node.name,
    }))

  const zones = nodes
    .filter((node) => node.type === 'zone')
    .map((node) => ({
      id: node.id,
      name: node.name,
      polygon: node.polygon,
      parentId: node.parentId,
    }))

  return { levels, zones }
}

// ============================================================
// 9. Execute Planify tools
// ============================================================

async function executePlanifyTools(
  sceneId: string,
  functionCalls: GeminiFunctionCall[],
): Promise<{
  toolExecutions: ToolExecutionRecord[]
  sceneVersion: number
}> {
  const operations = await getSceneOperations()

  const stored = await operations.loadStoredScene(sceneId)

  if (!stored) {
    throw new Error(`Scene not found: ${sceneId}`)
  }

  const graph = cloneAndValidateGraph(stored.graph)
  const sceneContext = getSceneContext(graph)

  if (sceneContext.levels.length === 0) {
    throw new Error(
      'No floor level exists in this scene. Create a floor in Pascal first.',
    )
  }

  // Temporary integration behavior:
  // use the first level until selected-level support is implemented.
  const activeLevelId = sceneContext.levels[0]?.id

  if (typeof activeLevelId !== 'string') {
    throw new Error('The active floor has an invalid ID.')
  }

  const activeLevel = graph.nodes[activeLevelId]

  if (!activeLevel) {
    throw new Error('Active floor node was not found.')
  }

  const pending: PendingToolExecution[] = []

  // ----------------------------------------------------------
  // A. Execute requested tools
  // ----------------------------------------------------------

  for (const call of functionCalls) {
    if (call.name !== 'create_gulf_room') {
      pending.push({
        call,
        status: 'error',
        details: {
          error: `Unsupported tool: ${call.name}`,
        },
      })

      continue
    }

    try {
      const validatedInput =
        CreateGulfRoomInputSchema.parse(
          call.args ?? {},
        ) as CreateGulfRoomInput

      const payload =
        planifyPlugin.buildRoomZone(validatedInput)

      const zoneNode = ZoneNode.parse({
        name: payload.name,
        color: payload.color,
        polygon: payload.polygon,
        parentId: activeLevelId,
        metadata: payload.metadata,
      })

      if (graph.nodes[zoneNode.id]) {
        throw new Error(
          `A node with ID ${zoneNode.id} already exists.`,
        )
      }

      graph.nodes[zoneNode.id] =
        zoneNode as unknown as Record<string, unknown>

      const currentChildren = Array.isArray(activeLevel.children)
        ? [...activeLevel.children]
        : []

      if (!currentChildren.includes(zoneNode.id)) {
        currentChildren.push(zoneNode.id)
      }

      activeLevel.children = currentChildren

      const p0 = payload.polygon[0]!
      const p1 = payload.polygon[1]!
      const p2 = payload.polygon[2]!

      pending.push({
        call,
        status: 'success',

        details: {
          zoneId: zoneNode.id,
          name: payload.name,
          spaceUse: payload.metadata.spaceUse,

          dimensionsMeters: [
            Math.abs(p1[0] - p0[0]),
            Math.abs(p2[1] - p1[1]),
          ],
        },
      })

      console.info('[Planify] Room node created in memory', {
        sceneId,
        zoneId: zoneNode.id,
        name: payload.name,
      })
    } catch (error) {
      pending.push({
        call,
        status: 'error',

        details: {
          error: getErrorMessage(error),
        },
      })
    }
  }

  // ----------------------------------------------------------
  // B. Save successful operations
  // ----------------------------------------------------------

  const successfulExecutions = pending.filter(
    (item) => item.status === 'success',
  )

  let currentVersion = stored.version

  if (successfulExecutions.length > 0) {
    try {
      const saved = await operations.saveScene({
        id: stored.id,
        name: stored.name,
        projectId: stored.projectId,
        ownerId: stored.ownerId,

        graph: graph as never,

        thumbnailUrl: stored.thumbnailUrl,

        expectedVersion: stored.version,
      })

      currentVersion = saved.version

      console.info('[Planify] Scene saved successfully', {
        sceneId,
        sceneVersion: currentVersion,
        createdZones: successfulExecutions.length,
      })
    } catch (error) {
      const saveError = getErrorMessage(error)

      console.error('[Planify] Scene save failed', {
        sceneId,
        error: saveError,
      })

      for (const execution of successfulExecutions) {
        execution.status = 'error'
        execution.details = {
          error: saveError,
        }
      }
    }
  }

  return {
    toolExecutions: pending.map((item) => ({
      tool: item.call.name,
      status: item.status,
      details: item.details,
    })),

    sceneVersion: currentVersion,
  }
}

// ============================================================
// 10. Main POST endpoint
// ============================================================

export async function POST(request: NextRequest) {
  const requestStartedAt = Date.now()
  const requestId = crypto.randomUUID()

  console.info('[Planify Chat API] Request received', {
    requestId,
  })

  // ----------------------------------------------------------
  // A. API configuration
  // ----------------------------------------------------------

  const apiKey = process.env.GEMINI_API_KEY

  if (!apiKey) {
    return NextResponse.json(
      {
        error: 'missing_api_key',
        message: 'GEMINI_API_KEY is not configured.',
        requestId,
      },
      { status: 500 },
    )
  }

  // ----------------------------------------------------------
  // B. Parse request
  // ----------------------------------------------------------

  let rawBody: unknown

  try {
    rawBody = await request.json()
  } catch {
    return NextResponse.json(
      {
        error: 'invalid_json',
        requestId,
      },
      { status: 400 },
    )
  }

  const parsed = chatRequestSchema.safeParse(rawBody)

  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'invalid_request',
        details: parsed.error.issues,
        requestId,
      },
      { status: 400 },
    )
  }

  const {
    sceneId,
    message,
    history,
  } = parsed.data

  try {
    // --------------------------------------------------------
    // C. Load scene
    // --------------------------------------------------------

    const operations = await getSceneOperations()
    const stored = await operations.loadStoredScene(sceneId)

    if (!stored) {
      return NextResponse.json(
        {
          error: 'scene_not_found',
          sceneId,
          requestId,
        },
        { status: 404 },
      )
    }

    const graph = cloneAndValidateGraph(stored.graph)
    const sceneContext = getSceneContext(graph)

    if (sceneContext.levels.length === 0) {
      return NextResponse.json(
        {
          error: 'no_level_in_scene',
          message:
            'The current scene has no floor level. Create a floor before adding rooms.',
          requestId,
        },
        { status: 400 },
      )
    }

    // --------------------------------------------------------
    // D. System prompt
    // --------------------------------------------------------

    const systemPrompt = [
      'You are Planify, an architectural AI assistant specialized in Gulf residential design.',
      'You are integrated into the Pascal architectural editor.',
      '',
      'You can inspect the current scene and execute Planify tools.',
      '',
      'Tool rules:',
      '1. If the user explicitly asks to create, add, or draw a room or zone, call create_gulf_room.',
      '2. Do not merely describe how to create the room when the user asks you to create it.',
      '3. Use the existing scene context.',
      '4. Room dimensions and coordinates use meters.',
      '5. Never invent a successful tool execution.',
      '6. Never claim a room was created unless the tool result confirms success.',
      '7. The current tool creates a ZoneNode only.',
      '8. It does not create walls, doors, windows, or full room topology.',
      '9. Do not claim Saudi Building Code compliance.',
      '10. Respond in the same language as the user.',
      '',
      `Scene ID: ${sceneId}`,
      `Levels: ${JSON.stringify(sceneContext.levels)}`,
      `Existing zones: ${JSON.stringify(sceneContext.zones)}`,
    ].join('\n')

    // --------------------------------------------------------
    // E. Conversation contents
    // --------------------------------------------------------

    const contents = [
      ...history.map((item) => ({
        role: item.role === 'assistant' ? 'model' : 'user',

        parts: [
          {
            text: item.content,
          },
        ],
      })),

      {
        role: 'user',

        parts: [
          {
            text: message,
          },
        ],
      },
    ]

    // --------------------------------------------------------
    // F. Gemini request
    // --------------------------------------------------------

    const geminiData = await callGemini(
      apiKey,
      contents,
      systemPrompt,
    )

    const candidate = geminiData.candidates?.[0]

    if (!candidate) {
      return NextResponse.json(
        {
          error: 'empty_model_response',
          message: 'Gemini returned no response candidate.',
          requestId,
        },
        { status: 502 },
      )
    }

    const parts = candidate.content?.parts ?? []

    const functionCalls = parts
      .filter((part) => part.functionCall)
      .map((part) => part.functionCall!)

    // --------------------------------------------------------
    // G. No function call
    // --------------------------------------------------------

    if (functionCalls.length === 0) {
      const directText = parts
        .map((part) => part.text ?? '')
        .join('')
        .trim()

      console.info('[Planify] Gemini did not call a tool', {
        requestId,
        finishReason: candidate.finishReason,
        durationMs: Date.now() - requestStartedAt,
      })

      return NextResponse.json({
        message:
          directText ||
          'لم يتم تنفيذ أي تعديل على المخطط. وضّح الغرفة التي تريد إنشاءها.',

        status: 'no_action',

        reason: 'model_did_not_call_tool',

        toolExecutions: [],

        sceneVersion: stored.version,

        requestId,
      })
    }

    // --------------------------------------------------------
    // H. Tool call limit
    // --------------------------------------------------------

    if (functionCalls.length > MAX_TOOL_CALLS) {
      return NextResponse.json(
        {
          error: 'too_many_tool_calls',
          message: `Maximum allowed tool calls: ${MAX_TOOL_CALLS}.`,
          requestId,
        },
        { status: 422 },
      )
    }

    // --------------------------------------------------------
    // I. Execute Planify tools
    // --------------------------------------------------------

    const executionResult = await executePlanifyTools(
      sceneId,
      functionCalls,
    )

    const {
      toolExecutions,
      sceneVersion,
    } = executionResult

    // --------------------------------------------------------
    // J. Determine execution status
    // --------------------------------------------------------

    const successCount = toolExecutions.filter(
      (item) => item.status === 'success',
    ).length

    const errorCount = toolExecutions.filter(
      (item) => item.status === 'error',
    ).length

    const status =
      successCount > 0 && errorCount > 0
        ? 'partial'
        : successCount > 0
          ? 'completed'
          : 'failed'

    const responseMessage =
      successCount > 0
        ? successCount === 1
          ? 'تم إنشاء الغرفة وحفظها في بيانات المخطط بنجاح.'
          : `تم إنشاء ${successCount} غرف وحفظ التعديلات بنجاح.`
        : 'لم أتمكن من تنفيذ التعديلات المطلوبة. راجع تفاصيل الأخطاء.'

    // --------------------------------------------------------
    // K. Return execution result
    // --------------------------------------------------------

    console.info('[Planify Chat API] Request completed', {
      requestId,
      sceneId,
      status,
      successCount,
      errorCount,
      sceneVersion,
      durationMs: Date.now() - requestStartedAt,
    })

    return NextResponse.json({
      message: responseMessage,

      status,

      toolExecutions,

      sceneVersion,

      requestId,
    })
  } catch (error) {
    const timedOut = isTimeoutError(error)

    console.error('[Planify Chat API] Request failed', {
      requestId,
      sceneId,
      timedOut,
      code: getErrorCode(error),
      message: getErrorMessage(error),
      durationMs: Date.now() - requestStartedAt,
    })

    return NextResponse.json(
      {
        error: timedOut
          ? 'gemini_timeout'
          : 'planify_chat_failed',

        message: timedOut
          ? 'Gemini did not respond within the allowed time. Please try again.'
          : getErrorMessage(error),

        requestId,
      },
      {
        status: timedOut ? 504 : 500,
      },
    )
  }
}
