-- Shell commands and both Rex palettes share the profile launcher.
local home = assert(os.getenv('HOME'))
local bin = home .. (home == '/home/jrg' and '/.local/bin/' or '/bin/')
local function run(command)
  local result, err = rex.exec(command, {timeout=35})
  if not result then error(err, 0) end
  if not result.ok then error(result.stderr or 'Launch failed', 0) end
  return assert(rex.json.decode(result.stdout))
end

local function destination(ctx)
  if ctx.session_id and ctx.block_id then
    local ok,p = pcall(rex.block.call,'com.superlogical.terminal','process',
      {session_id=ctx.session_id, block_id=ctx.block_id})
    if ok and p and p.foreground then return p.foreground.cwd end
  end
end

local function open(ctx, args)
  local anchor = assert(ctx.block_id, 'Select a Rex terminal first')
  local cmd = {bin .. 'buildplan', '--block',anchor}
  if args.session then
    table.insert(cmd,'--session')
    table.insert(cmd,args.session)
  end
  if args.offline then table.insert(cmd,'--local') end
  table.insert(cmd,'open')
  if args.name then table.insert(cmd,args.name) end
  return run(cmd)
end

rex.action {
  name = 'buildplan', title = 'Open or reuse a session plan', category = 'Work',
  keywords = 'checklist phase step sidecar plan progress',
  args = {name='string?', session='string?', offline='boolean?'},
  run = open,
}

local function launch(letter,ctx,args,forceM5)
  local onMac = forceM5 or args.m5
  local cmd = {bin .. letter}
  local function add(flag, value)
    if value and value ~= '' then
      table.insert(cmd, flag)
      table.insert(cmd, value)
    end
  end
  local dir = args.cwd
  if not dir and not args.session and (letter == 'L' or letter == 'F') then
    dir = destination(ctx) or (not onMac and not args.vps and home or nil)
  end
  add('--cwd',dir)
  add('--client',ctx.client_id)
  add('--agent',args.agent)
  add('--plan',args.plan)
  add('--task',args.task)
  add('--session',args.session)
  if ctx.block_id and letter ~= 'L' then add('--from',ctx.block_id) end
  if onMac then table.insert(cmd,'--local') end
  if args.vps then table.insert(cmd,'--vps') end
  if args.offline then table.insert(cmd,'--offline') end
  if args.fresh then table.insert(cmd,'--fresh') end
  if args.preview then table.insert(cmd,'--dry-run') end
  if args.background then table.insert(cmd,'--background') end
  if args.executor then table.insert(cmd,'--executor') end
  if args.name then table.insert(cmd,args.name) end
  return run(cmd)
end

local function launcher(key,letter,title,description)
  rex.action {
    name = key, title = letter .. ' · ' .. title, category = 'Work',
    description = description, keywords = 'session agent codex claude pi ' .. title,
    args = {name='string?',agent='string?',cwd='string?',plan='string?',session='string?',
      m5='boolean?',vps='boolean?',fresh='boolean?',offline='boolean?',background='boolean?',
      preview='boolean?',executor='boolean?',task='string?'},
    run = function(ctx, args)
      return launch(letter,ctx,args,key == 'f_local' or key == 'd_local')
    end,
  }
end

launcher('l','L','Light · M5','Stock agent and shell with direct execution. Use in a trusted folder.')
launcher('f','F','Focused · Hive','Start a session on Hive with a live build plan.')
launcher('d','D','Deep · Hive','Hand off this plan on Hive. A title alone sends no task.')
launcher('f_local','F','Focused · M5','Continue here on M5 with the same shared plan.')
launcher('d_local','D','Deep · M5','Run a handoff on the M5. Existing owners keep their assignment.')

rex.action {
  name = 'work_resume', title = 'Continue a session', category = 'Work',
  keywords = 'resume switch computer M5 Hive VPS plans',
  run = function(ctx)
    local cursor = ''
    while true do
      local cmd = {bin .. 'buildplan','sessions','--json'}
      if cursor ~= '' then table.insert(cmd,cursor) end
      local list = run(cmd)
      local rows,items = {},{}
      for _,s in ipairs(list.rows or {}) do
        if not s.ended and s.active and s.active ~= '' then
          table.insert(items,{label=s.title,subtitle=s.now .. ' · ' .. string.sub(s.id,-8)})
          table.insert(rows,s)
        end
      end
      cursor = list.cursor or ''
      if cursor ~= '' then table.insert(items,{label='More sessions…'}) end
      if #items == 0 then return 'No active sessions. Use F to begin.' end
      local picked = rex.ui.pick {title='Continue a session',items=items}
      if not picked then return 'Cancelled' end
      local row = rows[picked.index or 1]
      if row then
        local where = rex.ui.pick {title=row.title,items={
          {label='Focused on Hive',subtitle='Reopen the agent or continue on the VPS'},
          {label='Focused on M5',subtitle='Use a local agent with this plan'},
          {label='Deep on Hive',subtitle='Open the handoff for the active plan'},
          {label='Just the plan',subtitle='Show the plan beside this terminal'},
        }}
        if not where then return 'Cancelled' end
        local choice = where.index or 1
        if choice == 4 then return open(ctx,{session=row.id}) end
        return launch(choice == 3 and 'D' or 'F',ctx,{session=row.id,m5=choice==2})
      end
    end
  end,
}
