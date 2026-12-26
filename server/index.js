const express = require("express");
const fs = require("fs");
const http = require("http");
const { Server } = require("socket.io");
const app = express();
const port = 3000;
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static("public"));
app.use(express.json());
const checkTypes = {
  strength: "Strength",
  dexterity: "Dexterity",
  intelligence: "Intelligence",
  wisdom: "Wisdom",
  charisma: "Charisma",
  constitution: "Constitution",
  stealth: "Stealth"
};

function rollStat() {
  const result = rollDice(3, 6);
  return result.total;
}

function generateStats() {
  return {
    strength: rollStat(),
    dexterity: rollStat(),
    intelligence: rollStat(),
    wisdom: rollStat(),
    charisma: rollStat(),
    constitution: rollStat(),
    stealth: rollStat()
  };
}

function rollDie(sides) {
  return Math.floor(Math.random() * sides) + 1;
}

function rollDice(amount, sides) {
  const rolls = [];

  for (let i = 0; i < amount; i++) {
    rolls.push(rollDie(sides));
  }

  const total = rolls.reduce((sum, roll) => sum + roll, 0);

  return {
    amount,
    sides,
    rolls,
    total
  };
}

function loadQuests() {
    return JSON.parse(fs.readFileSync("./quests.json"));
}

function saveQuests(quests) {
    fs.writeFileSync("./quests.json", JSON.stringify(quests, null, 2));
}

function loadPlayers() {
    return JSON.parse(fs.readFileSync("./players.json"));
}

function savePlayers(players) {
    fs.writeFileSync("./players.json", JSON.stringify(players, null, 2));
}

function rollD20() {
    return Math.floor(Math.random() * 20) + 1;
}

function runCheck(player, checkType, difficulty) {
    difficulty = Number(difficulty);

    if (!Object.hasOwn(checkTypes, checkType)) {
        return {
            error: `Invalid check type: ${checkType}`,
            success: false
        };
    }

    if (!Number.isFinite(difficulty) || difficulty < 1) {
        return {
            error: "Invalid difficulty.",
            success: false
        };
    }

    const stats = player.stats || {};

    const baseModifier = Number(stats[checkType]) || 0;

    const equipmentBonus =
        getEquipmentBonus(player, checkType);

    const modifier = baseModifier + equipmentBonus;

    const roll = rollD20();
    const total = roll + modifier;

    return {
        checkType,
        checkName: checkTypes[checkType],
        difficulty,
        roll,
        baseModifier,
        equipmentBonus,
        modifier,
        total,
        success: total >= difficulty
    };
}

function loadItems() {
    return JSON.parse(
        fs.readFileSync("./items.json")
    );
}

function loadActionRequests() {
    return JSON.parse(
        fs.readFileSync("./actionRequests.json")
    );
}

function saveActionRequests(requests) {
    fs.writeFileSync(
        "./actionRequests.json",
        JSON.stringify(requests, null, 2)
    );
}

function saveItems(items) {
    fs.writeFileSync("./items.json", JSON.stringify(items, null, 2));
}

function loadCheckRequests() {
    return JSON.parse(
        fs.readFileSync("./checkRequests.json")
    );
}

function saveCheckRequests(requests) {
    fs.writeFileSync(
        "./checkRequests.json",
        JSON.stringify(requests, null, 2)
    );
}

function loadJoinRequests() {
    return JSON.parse(
        fs.readFileSync("./joinRequests.json")
    );
}

function saveJoinRequests(requests) {
    fs.writeFileSync("./joinRequests.json", JSON.stringify(requests, null, 2));
}

function loadCampaigns() {
    return JSON.parse(
        fs.readFileSync("./campaigns.json")
    );
}

function saveCampaigns(campaigns) {
    fs.writeFileSync(
        "./campaigns.json",
        JSON.stringify(campaigns, null, 2)
    );
}

function getEquipmentBonus(player, stat) {
  const items = loadItems();

  if (!player.inventory) {
    return 0;
  }

  let bonus = 0;

  player.inventory.forEach(itemId => {
    const item = items.find(i => i.id === itemId);

    if (item && item.bonuses && item.bonuses[stat]) {
      bonus += Number(item.bonuses[stat]);
    }
  });

  return bonus;
}

app.get("/", (req, res) => {
    res.send("Questbound server is running.");
});

app.get("/players", (req, res) => {
    const players = JSON.parse(
        fs.readFileSync("./players.json")
    );
    
    res.json(players);
});      

app.post("/requestaction", (req, res) => {
    const playerId = Number(req.body.playerId);
    const intent = req.body.intent;

    const players = loadPlayers();
    const requests = loadActionRequests();

    const player = players.find(
        p => p.id === playerId
    );

    if (!player) {
        return res.status(404).json({
            error: "Player not found."
        });
    }

    if (typeof intent !== "string" || !intent.trim()) {
        return res.status(400).json({
            error: "Describe your intended action."
        });
    }

    if (intent.trim().length > 1000) {
        return res.status(400).json({
            error: "Action description is too long."
        });
    }

    const newRequest = {
        id: require("crypto").randomUUID(),
        playerId: player.id,
        campaignId: player.campaignId,

        intent: intent.trim(),

        targetId: null,
        locationId: null,

        status: "pending",
        source: "player",

        adjudication: null,
        checkRequestIds: [],
        outcome: null,

        createdAt: new Date().toISOString(),
        resolvedAt: null
    };

    requests.push(newRequest);

    saveActionRequests(requests);

    io.emit("actionRequestsUpdated");

    res.status(201).json({
        message: "Action submitted to DM.",
        request: newRequest
    });
});

app.get("/actionrequests", (req, res) => {
    let requests = loadActionRequests();

    if (req.query.campaignId) {
        requests = requests.filter(
            request =>
                request.campaignId === req.query.campaignId
        );
    }

    if (req.query.playerId !== undefined) {
        const playerId = Number(req.query.playerId);

        if (!Number.isInteger(playerId) || playerId < 1) {
            return res.status(400).json({
                error: "Invalid player ID."
            });
        }

        requests = requests.filter(
            request => request.playerId === playerId
        );
    }

    res.json(requests);
});

app.post("/adjudicateaction", (req, res) => {
    const actionId = req.body.actionId;
    const decision = req.body.decision;
    const checkType = req.body.checkType;
    const difficulty = Number(req.body.difficulty);

    const explanation =
        String(req.body.explanation || "").trim();

    const actions = loadActionRequests();
    const players = loadPlayers();

    const action = actions.find(
        a => a.id === actionId
    );

    if (!action) {
        return res.status(404).json({
            error: "Action request not found."
        });
    }

    if (action.status !== "pending") {
        return res.status(409).json({
            error: "This action has already been adjudicated."
        });
    }

    const player = players.find(
        p =>
            p.id === action.playerId &&
            p.campaignId === action.campaignId
    );

    if (!player) {
        return res.status(404).json({
            error: "Player not found in this campaign."
        });
    }

    const allowedDecisions = [
        "approve",
        "deny",
        "check"
    ];

    if (!allowedDecisions.includes(decision)) {
        return res.status(400).json({
            error: "Invalid adjudication decision."
        });
    }

    if (explanation.length > 1000) {
        return res.status(400).json({
            error: "Explanation is too long."
        });
    }

    if (decision === "deny" && !explanation) {
        return res.status(400).json({
            error: "Provide a reason for denying the action."
        });
    }

    const now = new Date().toISOString();

    let newCheck = null;

    // Decision 1: Approve without a roll

    if (decision === "approve") {
        action.status = "approved";

        action.outcome = {
            success: true,
            message: explanation || "Action approved."
        };

        action.resolvedAt = now;
    }

    // Decision 2: Deny the action

    if (decision === "deny") {
        action.status = "denied";

        action.outcome = {
            success: false,
            message: explanation
        };

        action.resolvedAt = now;
    }

    // Decision 3: Require a stat check

    if (decision === "check") {
        if (!Object.hasOwn(checkTypes, checkType)) {
            return res.status(400).json({
                error: "Invalid check type."
            });
        }

        if (!Number.isInteger(difficulty) || difficulty < 1) {
            return res.status(400).json({
                error: "Invalid difficulty."
            });
        }

        const checks = loadCheckRequests();

        newCheck = {
            id: require("crypto").randomUUID(),

            actionRequestId: action.id,

            playerId: player.id,
            campaignId: player.campaignId,

            checkType,
            difficulty,

            reason: action.intent,
            explanation,

            source: "player_action",
            status: "pending",

            result: null,

            createdAt: now,
            resolvedAt: null
        };

        checks.push(newCheck);

        action.checkRequestIds.push(newCheck.id);

        action.status = "awaiting_check";

        saveCheckRequests(checks);
    }

    // Record the DM's decision

    action.adjudication = {
        decision,
        explanation,
        checkType: decision === "check" ? checkType : null,
        difficulty: decision === "check" ? difficulty : null,
        adjudicatedAt: now
    };

    saveActionRequests(actions);

    // Notify connected dashboards

    io.emit("actionRequestsUpdated");

    if (newCheck) {
        io.emit("checkRequestsUpdated");
    }

    res.json({
        message: "Action adjudicated successfully.",
        action,
        checkRequest: newCheck
    });
});

app.post("/requestcheck", (req, res) => {
    const playerId = Number(req.body.playerId);
    const checkType = req.body.checkType;
    const difficulty = Number(req.body.difficulty);
    const reason = String(req.body.reason || "").trim();

    const players = loadPlayers();
    const requests = loadCheckRequests();

    const player = players.find(
        p => p.id === playerId
    );

    if (!player) {
        return res.status(404).json({
            error: "Player not found."
        });
    }

    if (!Object.hasOwn(checkTypes, checkType)) {
        return res.status(400).json({
            error: "Invalid check type."
        });
    }

    if (!Number.isInteger(difficulty) || difficulty < 1) {
        return res.status(400).json({
            error: "Invalid difficulty."
        });
    }

    const newRequest = {
        id: require("crypto").randomUUID(),
        playerId: player.id,
        campaignId: player.campaignId,
        checkType,
        difficulty,
        reason,
        status: "pending",
        createdAt: new Date().toISOString()
    };

    requests.push(newRequest);

    saveCheckRequests(requests);

    io.emit("checkRequestsUpdated");

    res.json({
        message: "Stat check requested.",
        request: newRequest
    });
});

app.get("/checkrequests", (req, res) => {
    const requests = loadCheckRequests();

    res.json(requests);
});

app.post("/rollcheck", (req, res) => {
    const playerId = Number(req.body.playerId);
    const checkType = req.body.checkType;

    // Temporary server-controlled difficulty
    const difficulty = 20;

    const players = loadPlayers();
    const player = players.find(p => p.id === playerId);

    if (!player) {
        return res.status(404).json({
            error: "Player not found"
        });
    }

    const check = runCheck(player, checkType, difficulty);

    if (check.error) {
        return res.status(400).json(check);
    }

    res.json({
        player: player.name,
        check: check
    });
});

app.post("/rolldice", (req, res) => {
  const amount = Number(req.body.amount) || 1;
  const sides = Number(req.body.sides) || 20;

  const allowedSides = [4, 6, 8, 10, 12, 20, 100];

  if (!allowedSides.includes(sides)) {
    return res.status(400).json({
      error: "Invalid die type."
    });
  }

  const result = rollDice(amount, sides);

  res.json(result);
});

app.post("/requestjoin", (req, res) => {
    const requests = loadJoinRequests();

    const newRequest = {
        id: `REQ-${Date.now()}`,
        name: req.body.name,
        class: req.body.class,
        campaignId: req.body.campaignId,
        status: "pending"
    };

    requests.push(newRequest);
    saveJoinRequests(requests);
    io.emit("joinRequestsUpdated", requests);

    res.json({
        message: `${newRequest.name} requested to join.`,
        request: newRequest
    });
});

app.post("/approvejoin/", (req, res) => {
    const requestId = req.body.requestId;
    const requests = loadJoinRequests();
    const players = loadPlayers();
    const request = requests.find(r => r.id === requestId);
    if (!request) {
        return res.status(404).json({ error: "Join request not found" });
    }

    const existingPlayer = players.find(
  p =>
    p.campaignId === request.campaignId &&
    p.name.toLowerCase() === request.name.toLowerCase()
);

if (existingPlayer) {
  return res.status(400).json({
    error: "A player with that name already exists in this campaign."
  });
}

    const newPlayer = {
    id: players.length + 1,
    name: request.name,
    class: request.class,
    hp: 100,
    level: 1,
    xp: 0,
    statPoints: 0,

    statsLocked: false,
    statRerollsRemaining: 1,

    inventory: [],
    campaignId: request.campaignId,
    activeQuests: [],
    completedQuests: []
};

    players.push(newPlayer);

    const updatedRequests = requests.filter(r => r.id !== requestId);

    savePlayers(players);
    saveJoinRequests(updatedRequests);

    io.emit("playersUpdated", players);
    io.emit("joinRequestsUpdated", updatedRequests);

    res.json({
        message: `${newPlayer.name} approved and added to campaign.`,
        player: newPlayer,
        requests: updatedRequests
    });
});

app.post("/denyjoin/", (req, res) => {
    const requestId = req.body.requestId;
    const requests = loadJoinRequests();
    const request = requests.find(r => r.id === requestId);
  
    if (!request) {
        return res.status(404).json({ error: "Join request not found" });
    }
    const updatedRequests = requests.filter(r => r.id !== requestId);
    saveJoinRequests(updatedRequests);
    io.emit("joinRequestsUpdated", updatedRequests);
    res.json({
        message: `${request.name}'s request was denied.`,
        requests: updatedRequests
    });
});

app.post("/generatestats", (req, res) => {
    const playerId = Number(req.body.playerId);

    const players = loadPlayers();

    const player =
        players.find(p => p.id === playerId);

    if (!player) {
        return res.status(404).json({
            error: "Player not found"
        });
    }

    if (player.statsLocked) {
        return res.status(400).json({
            error: "Stats already accepted."
        });
    }

    player.stats = generateStats();

    savePlayers(players);

    io.emit("playersUpdated", players);

    res.json(player);
});

app.post("/rerollstats", (req, res) => {
    const playerId = Number(req.body.playerId);

    const players = loadPlayers();

    const player =
        players.find(p => p.id === playerId);

    if (!player) {
        return res.status(404).json({
            error: "Player not found"
        });
    }

    if (player.statsLocked) {
        return res.status(400).json({
            error: "Stats already accepted."
        });
    }

    if (player.statRerollsRemaining <= 0) {
        return res.status(400).json({
            error: "No rerolls remaining."
        });
    }

    player.stats = generateStats();

    player.statRerollsRemaining -= 1;

    savePlayers(players);

    io.emit("playersUpdated", players);

    res.json(player);
});

app.post("/acceptstats", (req, res) => {
    const playerId = Number(req.body.playerId);

    const players = loadPlayers();

    const player =
        players.find(p => p.id === playerId);

    if (!player) {
        return res.status(404).json({
            error: "Player not found"
        });
    }

    player.statsLocked = true;

    savePlayers(players);

    io.emit("playersUpdated", players);

    res.json({
        message: "Stats accepted.",
        player
    });
});

app.post("/upgradestat", (req, res) => {
  const playerId = Number(req.body.playerId);
  const stat = req.body.stat;

  const players = loadPlayers();

  const player =
    players.find(p => p.id === playerId);

  if (!player) {
    return res.status(404).json({
      error: "Player not found"
    });
  }

  if ((player.statPoints || 0) <= 0) {
    return res.status(400).json({
      error: "No stat points available"
    });
  }

  if (!player.stats) {
    return res.status(400).json({
      error: "Player has no stats"
    });
  }

  player.stats[stat] =
    (player.stats[stat] || 0) + 1;

  player.statPoints -= 1;

  savePlayers(players);

  io.emit("playersUpdated", players);

  res.json({
    message: `${stat} increased.`,
    player
  });
});

app.post("/removeplayer/", (req, res) => {
    const playerId = Number(req.body.playerId);

    const players = loadPlayers();
    const Player = players.find(p => p.id === playerId);
    if (!Player) {
        return res.status(404).json({ error: "Player not found" });
    }
    const updatedPlayers = players.filter(p => p.id !== playerId);
    savePlayers(updatedPlayers);
    io.emit("playersUpdated", updatedPlayers);
    res.json({
        message: `${Player.name} was removed from the campaign.`,
        players: updatedPlayers
    });
});

app.get("/quests", (req, res) => {
    const quests = loadQuests();
    res.json(quests);
});

app.post("/createquest", (req, res) => {
    const quests = loadQuests();

    const existingQuest = quests.find(
  q =>
    q.campaignId === req.body.campaignId &&
    q.title.toLowerCase() === req.body.title.toLowerCase()
);

if (existingQuest) {
  return res.status(400).json({
    error: "A quest with that title already exists in this campaign."
  });
}

    const newQuest = {
  id: `QUEST-${String(quests.length + 1).padStart(3, "0")}`,
  campaignId: req.body.campaignId,
  title: req.body.title,
  description: req.body.description,
  reward: req.body.reward,
  xpReward: Number(req.body.xpReward) || 0,
  joinable: req.body.joinable === true,
  status: "active",
  objectives: req.body.objectives || []
};
  quests.push(newQuest);

saveQuests(quests);

io.emit("questsUpdated", quests);

res.json({
  message: `${newQuest.title} created.`,
  quest: newQuest
});
});

app.post("/joinquest", (req, res) => {
    const playerId = Number(req.body.playerId);
    const questId = req.body.questId;

    const players = loadPlayers();
    const quests = loadQuests();

    const player = players.find(p => p.id === playerId);
    const quest = quests.find(q => q.id === questId);

    if (!player) return res.status(404).json({ error: "Player not found" });
    if (!quest) return res.status(404).json({ error: "Quest not found" });

    if (!quest.joinable) {
        return res.status(403).json({ error: "This quest is not joinable by players." });
    }

    if (!player.activeQuests) player.activeQuests = [];

    if (!player.activeQuests.includes(quest.id)) {
        player.activeQuests.push(quest.id);
    }
    
    if (!player.activeQuestSteps) player.activeQuestSteps = {};

    if (quest.startStepId && !player.activeQuestSteps[quest.id]) {
    player.activeQuestSteps[quest.id] = quest.startStepId;
}

    savePlayers(players);
    io.emit("playersUpdated", players);

    res.json({
        message: `${player.name} joined quest: ${quest.title}`,
        player
    });
});

app.post("/assignquest", (req, res) => {
    const playerId = Number(req.body.playerId);
    const questId = req.body.questId;

    const players = loadPlayers();
    const quests = loadQuests();

    const player = players.find(p => p.id === playerId);
    const quest = quests.find(q => q.id === questId);

    if (!player) return res.status(404).json({ error: "Player not found" });
    if (!quest) return res.status(404).json({ error: "Quest not found" });

    if (!player.activeQuests) player.activeQuests = [];

    if (!player.activeQuests.includes(quest.id)) {
        player.activeQuests.push(quest.id);
    }

    savePlayers(players);
    io.emit("playersUpdated", players);

    res.json({
        message: `${quest.title} assigned to ${player.name}.`,
        player
    });
});

app.get("/joinrequests", (req, res) => {
    const requests = loadJoinRequests();
    res.json(requests);
});

app.post("/choosequeststep", (req, res) => {
    const playerId = Number(req.body.playerId);
    const questId = req.body.questId;
    const choiceId = req.body.choiceId;

    const players = loadPlayers();
    const quests = loadQuests();

    const player = players.find(p => p.id === playerId);
    const quest = quests.find(q => q.id === questId);

    if (!player) return res.status(404).json({ error: "Player not found" });
    if (!quest) return res.status(404).json({ error: "Quest not found" });

    if (!quest.steps || !quest.startStepId) {
        return res.status(400).json({ error: "Quest has no step system yet" });
    }

    if (!player.activeQuestSteps) player.activeQuestSteps = {};

    const currentStepId =
        player.activeQuestSteps[quest.id] || quest.startStepId;

    const currentStep = quest.steps.find(step => step.id === currentStepId);

    if (!currentStep) {
        return res.status(404).json({ error: "Current step not found" });
    }

    const choice = currentStep.choices.find(c => c.id === choiceId);

    if (!choice) {
        return res.status(404).json({ error: "Choice not found" });
    }

    const check = runCheck(player, choice.checkType, choice.difficulty);
    
    if (check.error) {
    return res.status(400).json(check);
}

    const nextStepId = check.success
        ? choice.successStepId
        : choice.failStepId;

    player.activeQuestSteps[quest.id] = nextStepId;

    savePlayers(players);
    io.emit("playersUpdated", players);

    res.json({
        message: check.success ? "Check succeeded!" : "Check failed!",
        check,
        nextStepId,
        player
    });
});

app.get("/items", (req, res) => {
    const items = loadItems();
    res.json(items);
});

app.post("/createitem", (req, res) => {
    const items = loadItems();
    const newItem = {
        id: `ITEM-${String(items.length + 1).padStart(3, "0")}`,
        name: req.body.name,
        description: req.body.description,
        type: req.body.type,
        damage: Number(req.body.damage) || 0,
        heal: Number(req.body.heal) || 0,
        bonuses: req.body.bonuses || {}
    };
    items.push(newItem);
    saveItems(items);
    io.emit("itemsUpdated", items);
    res.json({
        message: `${newItem.name} created.`,
        item: newItem
    });
});

app.get("/damage/:id/:amount", (req, res) =>
{
    const playerID = Number (req. params.id);
    const damage = Number (req.params.amount);
    
    const players = JSON.parse(
        fs.readFileSync("./players.json")
    );

    const player = players.find(p => p.id === playerID);

    if (!player) {
        return res.status(404).json({ error: "Player not found" 
        });
    }    
        player.hp -= damage;
        fs.writeFileSync("./players.json", JSON.stringify(players, null, 2)
        );
        
        savePlayers(players);

        io.emit("playersUpdated", players);


        res.json(player);
    
});    

app.get("/heal/:id/:amount", (req, res) => {
    const playerId = Number(req.params.id);
    const heal = Number(req.params.amount);

    const players = loadPlayers();
    const player = players.find(p => p.id === playerId);

    if (!player) {
        return res.status(404).json({ error: "Player not found" });
    }

    player.hp += heal;

    savePlayers(players);

    io.emit("playersUpdated", players);

    res.json(player);
});

   
    app.get("/giveitem/:playerId/:itemId", (req, res) => {

    const playerId = Number(req.params.playerId);
    const itemId = req.params.itemId;

    const players = loadPlayers();
    const items = loadItems();

    const player = players.find(p => p.id === playerId);
    const item = items.find(i => i.id === itemId);

    if (!player) {
        return res.status(404).json({ error: "Player not found" });
    }

    if (!item) {
        return res.status(404).json({ error: "Item not found" });
    }

    if (!player.inventory) {
        player.inventory = [];
    }

    player.inventory.push(item.id);

    savePlayers(players);

    io.emit("playersUpdated", players);

    res.json({
        message: `${item.name} added to ${player.name}'s inventory.`,
        player: player
    });

});
app.get("/removeitem/:playerId/:itemId", (req, res) => {
    const playerId = Number(req.params.playerId);
    const itemId = req.params.itemId;

    const players = loadPlayers();
    const player = players.find(p => p.id === playerId);

    if (!player) {
        return res.status(404).json({ error: "Player not found" });
    }

    if (!player.inventory) {
        player.inventory = [];
    }

    const itemIndex = player.inventory.indexOf(itemId);

    if (itemIndex === -1) {
        return res.status(404).json({ error: "Item not in inventory" });
    }

    player.inventory.splice(itemIndex, 1);

    savePlayers(players);

    io.emit("playersUpdated", players);

    res.json({
        message: `${itemId} removed from ${player.name}'s inventory.`,
        player: player
    });
});

app.get("/campaigns", (req, res) => {
    const campaigns = loadCampaigns();
    res.json(campaigns);
});

app.post("/completequest", (req, res) => {
  const playerId = Number(req.body.playerId);
  const questId = req.body.questId;

  const players = loadPlayers();
  const quests = loadQuests();

  const player = players.find(p => p.id === playerId);
  const quest = quests.find(q => q.id === questId);

  if (!player) {
    return res.status(404).json({ error: "Player not found" });
  }

  if (!quest) {
    return res.status(404).json({ error: "Quest not found" });
  }

  if (!player.activeQuests) {
    player.activeQuests = [];
  }

  if (!player.completedQuests) {
    player.completedQuests = [];
  }

  if (!player.activeQuests.includes(questId)) {
    return res.status(400).json({
      error: "Player does not have this quest active."
    });
  }

  player.activeQuests = player.activeQuests.filter(
    id => id !== questId
  );

  if (!player.completedQuests.includes(questId)) {
    player.completedQuests.push(questId);
  }

  player.xp = (player.xp || 0) + (quest.xpReward || 0);

  while (player.xp >= 100) {
  player.level += 1;
  player.xp -= 100;
  player.statPoints = (player.statPoints || 0) + 1;
}

  savePlayers(players);

  io.emit("playersUpdated", players);

  res.json({
    message: `${player.name} completed quest: ${quest.title}`,
    reward: quest.reward,
    xpReward: quest.xpReward,
    player: player
  });
});


io.on("connection", (socket) => {
    console.log("A Questbound device connected: ");
});

app.post("/completeobjective", (req, res) => {
  const questId = req.body.questId;
  const objectiveId = req.body.objectiveId;

  const quests = loadQuests();

  const quest = quests.find(q => q.id === questId);

  if (!quest) {
    return res.status(404).json({ error: "Quest not found" });
  }

  if (!quest.objectives) {
    return res.status(400).json({ error: "Quest has no objectives" });
  }

  const objective = quest.objectives.find(
    obj => obj.id === objectiveId
  );

  if (!objective) {
    return res.status(404).json({ error: "Objective not found" });
  }

  objective.completed = true;

  saveQuests(quests);

  io.emit("questsUpdated", quests);

  res.json({
    message: `Objective completed: ${objective.text}`,
    quest: quest
  });
});

app.post("/createcampaign", (req, res) => {
  const campaigns = loadCampaigns();

  const existingCampaign = campaigns.find(
  c => c.name.toLowerCase() === req.body.name.toLowerCase()
);

if (existingCampaign) {
  return res.status(400).json({
    error: "A campaign with that name already exists."
  });
}

  const newCampaign = {
    id: `CAMP-${String(campaigns.length + 1).padStart(3, "0")}`,
    name: req.body.name,
    dm: req.body.dm,
    description: req.body.description || ""
  };

  campaigns.push(newCampaign);

  saveCampaigns(campaigns);

  io.emit("campaignsUpdated", campaigns);

  res.json({
    message: `${newCampaign.name} created.`,
    campaign: newCampaign
  });
});

app.post("/deletequest", (req, res) => {
  const questId = req.body.questId;

  const quests = loadQuests();
  const players = loadPlayers();

  const quest = quests.find(q => q.id === questId);

  if (!quest) {
    return res.status(404).json({ error: "Quest not found" });
  }

  const updatedQuests = quests.filter(q => q.id !== questId);

  players.forEach(player => {
    if (player.activeQuests) {
      player.activeQuests = player.activeQuests.filter(id => id !== questId);
    }

    if (player.completedQuests) {
      player.completedQuests = player.completedQuests.filter(id => id !== questId);
    }
  });

  saveQuests(updatedQuests);
  savePlayers(players);

  io.emit("questsUpdated", updatedQuests);
  io.emit("playersUpdated", players);

  res.json({
    message: `${quest.title} deleted.`,
    quests: updatedQuests
  });
});

server.listen(port, () => {
    console.log(`Questbound server running at http://localhost:${port}`);
});