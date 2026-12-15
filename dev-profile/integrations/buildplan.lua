-- The Rex palette, rex do and the shell use the same launchers.
local home = assert(os.getenv('HOME'))
local function run(command)
  local result, err = rex.exec(command, {timeout = 25})
  if not result then error(err, 0) end
  if not result.ok then error(result.stderr or 'Launch failed', 0) end
  return assert(rex.json.decode(result.stdout))
end

rex.action {
  name = 'buildplan', title = 'Open or reuse a build plan', category = 'Work',
  keywords = 'checklist phase step sidecar plan progress',
  args = { name = 'string?' },
  run = function(ctx, args)
    local anchor = assert(ctx.block_id, 'Select a Rex terminal first')
    local cmd = {home .. '/bin/buildplan', '--block', anchor, 'open'}
    if args.name then table.insert(cmd,args.name) end
    return run(cmd)
  end,
}

local function launcher(letter, title, description)
  rex.action {
    name = string.lower(letter), title = letter .. ' · ' .. title, category = 'Work',
    description = description, keywords = 'session agent codex claude pi ' .. title,
    args = {name='string?', agent='string?', cwd='string?', plan='string?',
            background='boolean?', preview='boolean?', executor='boolean?', task='string?'},
    run = function(ctx, args)
      local cmd = {home .. '/bin/' .. letter}
      local function add(flag, value)
        if value and value ~= '' then
          table.insert(cmd, flag)
          table.insert(cmd, value)
        end
      end
      local dir = args.cwd
      if not dir and letter ~= 'D' then
        if ctx.session_id and ctx.block_id then
          local ok, p = pcall(rex.block.call,'com.superlogical.terminal','process',
                             {session_id=ctx.session_id, block_id=ctx.block_id})
          if ok and p and p.foreground then dir = p.foreground.cwd end
        end
        dir = dir or home
      end
      add('--cwd', dir)
      add('--client', ctx.client_id)
      add('--agent', args.agent)
      add('--plan', args.plan)
      add('--task', args.task)
      if args.preview then table.insert(cmd, '--dry-run') end
      if args.background then table.insert(cmd, '--background') end
      if args.executor then table.insert(cmd, '--executor') end
      if args.name then table.insert(cmd, args.name) end
      return run(cmd)
    end,
  }
end

launcher('L','Light · M5','Stock agent and shell. Direct execution without permission prompts. Use only in a trusted folder.')
launcher('F','Focused · M5','Start the agent in this folder with a live build plan.')
launcher('D','Deep · Hive VPS','Start a persistent VPS session and build plan, ready for a handoff.')
