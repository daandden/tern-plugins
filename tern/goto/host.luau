-- Go to picker, host half: the `picker` block. It shows the panes that the window half passes in as
-- Tern's own picker rows, under a header for each session, each with its status mark, its working
-- time or waiting time and a jump number, and reports the row you pick as a goto: link. Under
-- their own header above the sessions, the Waiting on you rows (marked `group`) repeat the panes
-- that wait for you, each with its session and tab. It opens on the Agents tab, or on All panes
-- when no pane runs an agent. Idle agents stay out of the Waiting on you group until you show
-- them; tern.kv keeps that choice under `waiting_idle`.
--
-- Keys: a typed letter or space goes into the search at once. The search filters the session rows
-- (the Waiting on you rows hide), highlights the matching characters and shows in the head.
-- A digit is a jump number and goes to its row, so a search holds no digits. With more than 9
-- rows, every jump number has two digits; after the first digit, the reachable numbers show the
-- typed digit highlighted and rows that the second digit cannot reach dim. Up/Down move, Enter
-- goes to the row, Tab switches between Agents and All panes. Esc undoes one step: the first
-- digit, then the search; with nothing to undo it closes. Backspace clears the first digit, else
-- deletes the last character.
-- Actions also sit behind the prefix ctrl+;: then a switches Agents and All panes, i shows or
-- hides idle agents in the group, and any other key only ends the prefix. A click on a tab, on the
-- eye in the head or on its esc keycap does the same as the keys.

local ui = tern.ui

-- The words of a row that a search matches, in lower case: the text the row shows (its label and a
-- remote host) and the names of its tab and session, so a search like "alpha tmp" finds a pane by
-- its session too.
local function search_text(row, rows)
	local parts = { row.label, row.host or "" }
	if row.tab then
		table.insert(parts, rows[row.tab].label)
	end
	if row.session then
		table.insert(parts, rows[row.session].label)
	end
	return string.lower(table.concat(parts, " "))
end

-- Whether every word of `query` is in `text`.
local function matches(text, query)
	for word in string.gmatch(string.lower(query), "%S+") do
		if string.find(text, word, 1, true) == nil then
			return false
		end
	end
	return true
end

-- Whether a row shows with the filter. The Agents tab shows agent panes, All panes shows every
-- pane. The panes of a split tab stand for that tab, and a session is a header, not a row, unless
-- it has no tabs to list under it. A Waiting on you row of an idle agent shows only when
-- `state.idle` is on.
local function in_view(state, i, all)
	local row = state.rows[i]
	if row.group and row.status == "idle" and not state.idle then
		return false
	end
	if row.kind == "session" then
		return all and #state.tabs_of[i] == 0
	elseif row.kind == "tab" and state.panes_of[i] then
		return false
	end
	return all or row.agent == true
end

-- Tab status priority; statuses absent from this table rank last.
local TAB_ORDER = {
	input = 1,
	error = 2,
	alert = 3,
	done = 4,
	paused = 5,
	idle = 6,
	retrying = 7,
	compacting = 8,
	working = 9,
	background = 10,
	running = 11,
	exited = 12,
}
local QUIET = 13

-- Indexes the rows by session and tab, preserving input order and excluding Waiting on you rows.
local function tree_links(rows)
	local sessions, tabs_of, panes_of = {}, {}, {}
	for i, row in rows do
		if row.group then
			continue
		elseif row.kind == "session" then
			table.insert(sessions, i)
			tabs_of[i] = {}
		elseif row.kind == "tab" then
			table.insert(tabs_of[row.session], i)
		elseif row.kind == "pane" then
			panes_of[row.tab] = panes_of[row.tab] or {}
			table.insert(panes_of[row.tab], i)
		end
	end
	return sessions, tabs_of, panes_of
end

-- The start of a row's working or waiting time, or nil when it shows none.
local function time_at(row)
	return if row.time then row.time.at else nil
end

-- Whether the row with time start `at_a` and index `a` comes before the other one: the longer
-- time, which started earlier, first, then the rows with no time, each in Tern's order.
local function longer_first(at_a, at_b, a, b)
	if at_a and at_b and at_a ~= at_b then
		return at_a < at_b
	elseif (at_a == nil) ~= (at_b == nil) then
		return at_a ~= nil
	end
	return a < b
end

-- Returns the tab's status rank, using only agent panes unless all panes are shown, and the start
-- of the longest time among the panes that give that rank.
local function tab_rank(state, i)
	local panes = state.panes_of[i]
	if panes == nil then
		local row = state.rows[i]
		return TAB_ORDER[row.status or ""] or QUIET, time_at(row)
	end
	local rank, at = QUIET, nil
	for _, p in panes do
		local pane = state.rows[p]
		if state.all or pane.agent then
			local pane_rank, pane_at = TAB_ORDER[pane.status or ""] or QUIET, time_at(pane)
			if pane_rank < rank then
				rank, at = pane_rank, pane_at
			elseif pane_rank == rank and pane_at and (at == nil or pane_at < at) then
				at = pane_at
			end
		end
	end
	return rank, at
end

-- Orders each session's tabs by status, then by time, longest first, and the panes of a split tab
-- by time, longest first. Rows with no time keep Tern's order.
local function tree_order(state)
	local order = {}
	for _, session in state.sessions do
		table.insert(order, session)
		local tabs = table.clone(state.tabs_of[session])
		local rank, at = {}, {}
		for _, tab in tabs do
			rank[tab], at[tab] = tab_rank(state, tab)
		end
		table.sort(tabs, function(a, b)
			if rank[a] ~= rank[b] then
				return rank[a] < rank[b]
			end
			return longer_first(at[a], at[b], a, b)
		end)
		for _, tab in tabs do
			table.insert(order, tab)
			local panes = table.clone(state.panes_of[tab] or {})
			table.sort(panes, function(a, b)
				return longer_first(time_at(state.rows[a]), time_at(state.rows[b]), a, b)
			end)
			table.move(panes, 1, #panes, #order + 1, order)
		end
	end
	return order
end

-- How many rows a tab of the picker lists under the session headers.
local function count_rows(state, all)
	local count = 0
	for i, row in state.rows do
		if not row.group and in_view(state, i, all) then
			count += 1
		end
	end
	return count
end

-- The indexes of the rows the list shows, after the filter. With no search: the Waiting on you
-- rows, then the rows of each session. With a search: the session rows that match.
local function refilter(state)
	local shown = {}
	if state.query == "" then
		for i, row in state.rows do
			if row.group and in_view(state, i, state.all) then
				table.insert(shown, i)
			end
		end
	end
	for _, i in tree_order(state) do
		if in_view(state, i, state.all) and matches(state.texts[i], state.query) then
			table.insert(shown, i)
		end
	end
	state.shown = shown
	state.digit = nil
end

-- The jump number of the shown row at `position` as text: one digit when the list has 9 rows or
-- fewer, else two digits up to 99. Nil past the last number.
local function jump_number(state, position)
	if position > 99 then
		return nil
	end
	return string.format(if #state.shown <= 9 then "%d" else "%02d", position)
end

-- The position of the cursor in the shown rows, or 0 when its row is hidden.
local function cursor_position(state)
	for position, i in state.shown do
		if i == state.cursor then
			return position
		end
	end
	return 0
end

-- Moves the cursor to the shown row at `position`, clamped to the list.
local function move_to(state, position)
	local i = state.shown[math.clamp(position, 1, math.max(1, #state.shown))]
	if i then
		state.cursor = i
	end
end

-- Moves the cursor `delta` rows up or down. At either end of the list it stays.
local function step(state, delta)
	move_to(state, cursor_position(state) + delta)
end

-- Puts the cursor on the first Waiting on you row, else on the row of the pane you are in
-- (`state.current`), else on the first row of your session, else on the first row.
local function place_cursor(state)
	local first = state.shown[1]
	if first and state.rows[first].group then
		state.cursor = first
		return
	end
	state.cursor = state.current
	if cursor_position(state) > 0 then
		return
	end
	local here = state.rows[state.current]
	for _, i in state.shown do
		if here and state.rows[i].session == here.session then
			state.cursor = i
			return
		end
	end
	move_to(state, 1)
end

-- Sets the search. The cursor goes to the first match, or, when the search is empty, to where it
-- starts on open.
local function set_query(state, query)
	state.query = query
	refilter(state)
	if query == "" then
		place_cursor(state)
	else
		move_to(state, 1)
	end
end

-- Reports the row at index `i` to the window half, which moves focus there and closes the picker.
local function go(state, i, cx)
	local to = state.rows[i]
	cx:open("goto:" .. to.kind .. "/" .. string.format("%d", to.id))
end

-- Handles a typed digit: the jump number it completes goes to its row.
local function press_digit(state, digit, cx)
	local count = math.min(#state.shown, 99)
	local position
	if #state.shown <= 9 then
		position = tonumber(digit)
	elseif state.digit == nil then
		if tonumber(digit) * 10 <= count then
			state.digit = digit
		end
		return
	else
		position = tonumber(state.digit .. digit)
		state.digit = nil
	end
	if position >= 1 and position <= count then
		go(state, state.shown[position], cx)
	end
end

-- Adds `extra` to the style tokens `tokens`.
local function with(tokens, extra)
	if extra == nil then
		return tokens
	end
	return if tokens then tokens .. " " .. extra else extra
end

-- `text` as spans in `tokens`, with each part that a word of `query` matches (ignoring case) in
-- the highlight tokens.
local function highlighted(text, query, tokens)
	local marked = {}
	local lower = string.lower(text)
	for word in string.gmatch(string.lower(query), "%S+") do
		local from = 1
		while true do
			local s, e = string.find(lower, word, from, true)
			if s == nil then
				break
			end
			for b = s, e do
				marked[b] = true
			end
			from = e + 1
		end
	end
	local spans = {}
	local start = 1
	for b = 2, #text + 1 do
		if b > #text or (marked[b] or false) ~= (marked[start] or false) then
			local part = string.sub(text, start, b - 1)
			table.insert(spans, ui.span(part, if marked[start] then with(tokens, "accent strong") else tokens))
			start = b
		end
	end
	return spans
end

-- What each pane status shows: a mark before the name, and the status's words as the row's
-- tooltip. A busy status is a mark that moves and an idle one a hollow ring, which window.luau
-- draws on a no-break space, because Tern keeps only its own style tokens: "num" is the hook, and
-- the second token picks the mark (accent: turning arc, em: orbiting dot, ins: sliding bar, del:
-- one of three dots, mark: widening rings, muted: hollow ring). A status that waits for you is a
-- still Nerd Font glyph in a Tern tone, with the "icon" token as its hook. window.luau sizes every
-- mark, and the empty mark of a row with no status, to one slot, so the names line up.
local STATUS = {
	input = { glyph = "\u{F059}", tokens = "icon warning", words = "Waits for your input" },
	retrying = { tokens = "num mark", words = "Retrying" },
	compacting = { tokens = "num ins", words = "Compacting" },
	working = { tokens = "num accent", words = "Working" },
	error = { glyph = "\u{F071}", tokens = "icon error", words = "Error" },
	background = { tokens = "num del", count = 3, words = "Background jobs running" },
	done = { glyph = "\u{F00C}", tokens = "icon success", words = "Done" },
	paused = { glyph = "\u{F04C}", tokens = "icon muted", words = "Paused" },
	idle = { tokens = "num muted", words = "Idle" },
	exited = { glyph = "\u{F00D}", tokens = "icon error", words = "Exited" },
	running = { tokens = "num em", words = "Running a command" },
	alert = { glyph = "\u{F0F3}", tokens = "icon error", words = "Alert" },
}

-- The row tone of each kind of time, which the palette sheet in window.luau gives the time column:
-- working time in the accent, waiting time in the warning tone.
local TIME_TONE = { working = "accent", waiting = "warning" }

-- The jump number as spans. After the first of two digits, a row that the second digit reaches
-- shows that digit in the accent.
local function number_spans(state, number, dim)
	if state.digit and string.sub(number, 1, 1) == state.digit then
		return {
			ui.span(string.sub(number, 1, 1), "accent strong"),
			ui.span(string.sub(number, 2), "muted"),
		}
	end
	return { ui.span(number, with("muted", dim)) }
end

-- Where a row's pane is, as spans: a Waiting on you row names its session, and a pane of a split
-- tab names that tab. A tab with no name of its own takes the title of its focused pane, so a tab
-- label that equals the pane's name is left out.
local function place_spans(state, row, dim)
	local names = {}
	if row.group then
		table.insert(names, state.rows[row.session].label)
	end
	local tab = if row.tab then state.rows[row.tab].label else nil
	if tab and tab ~= row.label then
		table.insert(names, tab)
	end
	return highlighted(table.concat(names, " / "), state.query, dim)
end

-- One row as a picker item: the status mark and the name (search matches highlighted), the place,
-- and the working or waiting time and the jump number in their columns.
local function picker_item(state, position, i)
	local row = state.rows[i]
	local number = jump_number(state, position)
	local reachable = state.digit == nil or (number ~= nil and string.sub(number, 1, 1) == state.digit)
	local dim = if reachable then nil else "dim"
	local label: { any } = {}
	local status = STATUS[row.status or ""]
	if status then
		local tokens = with(status.tokens, dim)
		for _ = 1, status.count or 1 do
			table.insert(label, ui.span(status.glyph or "\u{00A0}", tokens))
		end
	else
		table.insert(label, ui.span("\u{00A0}", "icon"))
	end
	for _, span in highlighted(row.label, state.query, dim) do
		table.insert(label, span)
	end
	local item: { [string]: any } = {
		id = tostring(i),
		label = label,
		facts = { number = if number then number_spans(state, number, dim) else nil },
	}
	local place = place_spans(state, row, dim)
	if #place > 0 then
		item.detail = place
	end
	if status then
		item.title = status.words
	end
	if row.time then
		item.facts.time = math.max(0, os.time() - row.time.at) * 1000
		item.tone = TIME_TONE[row.time.kind]
	end
	return item
end

-- The header of a session's rows: its name, and the host of a remote session.
local function session_header(state, i)
	local row = state.rows[i]
	local label = highlighted(row.label, state.query, nil)
	if row.host then
		table.insert(label, ui.span("  @" .. row.host, "muted"))
	end
	return { group = "session-" .. i, label = label }
end

-- The head's title while the ctrl+; prefix waits: the action keys, each named by what it does now.
local function prefix_title(state)
	if not state.prefix then
		return nil
	end
	return {
		ui.span("a", "key"),
		ui.span(if state.all then " agents only  " else " all panes  "),
		ui.span("i", "key"),
		ui.span(if state.idle then " hide idle  " else " show idle  "),
		ui.span("esc", "key"),
		ui.span(" cancel"),
	}
end

-- The picker: Tern's picker node, drawn in the block's layer as a sheet over the whole floating
-- pane. The Waiting on you rows come under their own group header, then the rows of each session
-- under its name.
local function picker_view(state)
	local items, order = {}, {}
	local waiting = nil
	local session = nil
	for position, i in state.shown do
		local row = state.rows[i]
		if row.group then
			if waiting == nil then
				waiting = { group = "waiting", label = "Waiting on you", count = 0 }
				table.insert(order, waiting)
			end
			waiting.count += 1
		elseif session ~= (row.session or i) then
			session = row.session or i
			table.insert(order, session_header(state, session))
		end
		table.insert(items, picker_item(state, position, i))
		table.insert(order, tostring(i))
	end
	return ui.node("picker", {
		key = "goto",
		role = "goto.picker",
		size = "screen",
		density = "snug",
		layout = "rows",
		preview = "none",
		icon = "search",
		title = prefix_title(state),
		query = state.query,
		placeholder = "Go to a session, tab or pane…",
		noun = "panes",
		tabs = {
			{ id = "agents", label = "Agents", count = state.agent_count },
			{ id = "all", label = "All panes", count = state.all_count },
		},
		tab = if state.all then "all" else "agents",
		items = items,
		order = order,
		selected = tostring(state.cursor),
		current = { tostring(state.current) },
		columns = { { id = "time", format = "elapsed" }, { id = "number", min = 2 } },
		actions = {
			{ id = "idle", label = "Show idle", keys = { "ctrl+;", "i" }, icon = "eye", on = state.idle, head = true },
		},
	})
end

-- Shows the Agents tab (`all` false) or All panes. A cursor whose row the view hides starts again
-- where it starts on open.
local function show_all(state, all)
	state.all = all
	refilter(state)
	if cursor_position(state) == 0 then
		place_cursor(state)
	end
end

-- Shows or hides idle agents in the Waiting on you group. A cursor on a row that hides starts again
-- where it starts on open.
local function toggle_idle(state)
	state.idle = not state.idle
	tern.kv.set("waiting_idle", state.idle)
	refilter(state)
	if cursor_position(state) == 0 then
		place_cursor(state)
	end
end

-- Handles the key after the ctrl+; prefix: a switches Agents and All panes, i shows or hides
-- idle agents. Every key ends the prefix, and any other key does nothing else.
local function action_key(state, key)
	state.prefix = false
	if key.ctrl or key.alt or key.meta then
		return
	end
	if key.text == "a" then
		show_all(state, not state.all)
	elseif key.text == "i" then
		toggle_idle(state)
	end
end

-- Handles a key with no prefix waiting: search, jump numbers, moves, tabs, Esc and the ctrl+; prefix.
local function picker_key(state, key, cx)
	local name = key.name
	local text = key.text
	if key.ctrl and name == ";" and not (key.alt or key.meta) then
		state.prefix = true
	elseif name == "escape" then
		if state.digit then
			state.digit = nil
		elseif state.query ~= "" then
			set_query(state, "")
		else
			cx:open("goto:close")
		end
	elseif name == "enter" then
		if state.rows[state.cursor] and cursor_position(state) > 0 then
			go(state, state.cursor, cx)
		end
	elseif name == "up" then
		step(state, -1)
	elseif name == "down" then
		step(state, 1)
	elseif name == "tab" then
		show_all(state, not state.all)
	elseif name == "backspace" then
		if state.digit then
			state.digit = nil
		else
			local last = utf8.offset(state.query, -1)
			if last == nil then
				return false
			end
			set_query(state, string.sub(state.query, 1, last - 1))
		end
	elseif key.ctrl or key.alt or key.meta or text == nil or text == "" then
		return false
	elseif string.match(text, "^%d$") then
		press_digit(state, text, cx)
	else
		set_query(state, state.query .. text)
	end
	return true
end

tern.block.define("picker", {
	init = function(_cx, args, _saved)
		local ok, data = pcall(tern.json.decode, args[1] or "")
		local rows = if ok and type(data) == "table" and type(data.rows) == "table" then data.rows else {}
		local texts = {}
		for i, row in rows do
			texts[i] = search_text(row, rows)
		end
		local sessions, tabs_of, panes_of = tree_links(rows)
		local state = {
			rows = rows,
			texts = texts,
			sessions = sessions,
			tabs_of = tabs_of,
			panes_of = panes_of,
			shown = {},
			current = if ok and type(data) == "table" then data.current or 1 else 1,
			cursor = 1,
			all = false,
			idle = tern.kv.get("waiting_idle") == true,
			query = "",
			prefix = false,
			digit = nil,
		}
		state.agent_count = count_rows(state, false)
		state.all_count = count_rows(state, true)
		state.all = state.agent_count == 0
		refilter(state)
		place_cursor(state)
		return state
	end,

	title = function(_state)
		return "Go to"
	end,

	view = function(state, _cx)
		return { layer = ui.col({ picker_view(state) }) }
	end,

	-- The key after ctrl+; is used up by the prefix.
	key = function(state, key, cx)
		if state.prefix then
			action_key(state, key)
			return true
		end
		return picker_key(state, key, cx)
	end,

	-- A click on a row goes there. A click on a tab switches the view, the head's eye shows or hides
	-- idle agents, its esc keycap closes the picker, and the empty search's Clear button clears it.
	event = function(state, ev, cx)
		if (ev.ev == "select" or ev.ev == "activate") and type(ev.item) == "string" then
			local i = tonumber(ev.item)
			if i and state.rows[i] then
				go(state, i, cx)
			end
		elseif ev.ev == "action" then
			if ev.act == "tab" then
				show_all(state, ev.value == "all")
			elseif ev.act == "idle" then
				toggle_idle(state)
			elseif ev.act == "close" then
				cx:open("goto:close")
			elseif ev.act == "clear" then
				set_query(state, "")
			end
		end
	end,
})
