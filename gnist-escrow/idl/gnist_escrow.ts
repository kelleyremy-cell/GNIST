/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/gnist_escrow.json`.
 */
export type GnistEscrow = {
  "address": "Hw53K54mLDp6CWGE91vqyNFJ1gc4zgagW6nXwSUsAKGP",
  "metadata": {
    "name": "gnistEscrow",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Gnist milestone escrow: founder-funded USDC vault PDA with per-milestone release and a fixed 5% platform fee"
  },
  "instructions": [
    {
      "name": "addMilestone",
      "docs": [
        "Founder adds milestone `index` (0, 1, 2, ... in order)."
      ],
      "discriminator": [
        165,
        18,
        177,
        128,
        204,
        172,
        23,
        249
      ],
      "accounts": [
        {
          "name": "founder",
          "writable": true,
          "signer": true,
          "relations": [
            "escrow"
          ]
        },
        {
          "name": "escrow",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  110,
                  105,
                  115,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  101,
                  115,
                  99,
                  114,
                  111,
                  119
                ]
              },
              {
                "kind": "account",
                "path": "escrow.projectId",
                "account": "escrow"
              }
            ]
          }
        },
        {
          "name": "milestone",
          "writable": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "index",
          "type": "u8"
        },
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "approve",
      "docs": [
        "Founder approves a submitted milestone: 95% developer, 5% platform."
      ],
      "discriminator": [
        69,
        74,
        217,
        36,
        115,
        117,
        97,
        76
      ],
      "accounts": [
        {
          "name": "founder",
          "signer": true,
          "relations": [
            "escrow"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  110,
                  105,
                  115,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "escrow",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  110,
                  105,
                  115,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  101,
                  115,
                  99,
                  114,
                  111,
                  119
                ]
              },
              {
                "kind": "account",
                "path": "escrow.projectId",
                "account": "escrow"
              }
            ]
          },
          "relations": [
            "milestone"
          ]
        },
        {
          "name": "milestone",
          "writable": true
        },
        {
          "name": "mint"
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  110,
                  105,
                  115,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "escrow"
              }
            ]
          }
        },
        {
          "name": "developerToken",
          "writable": true
        },
        {
          "name": "platformToken",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": []
    },
    {
      "name": "cancelOffer",
      "docs": [
        "Founder withdraws the offer before hiring: full refund, vault closed, no fee."
      ],
      "discriminator": [
        92,
        203,
        223,
        40,
        92,
        89,
        53,
        119
      ],
      "accounts": [
        {
          "name": "founder",
          "writable": true,
          "signer": true,
          "relations": [
            "escrow"
          ]
        },
        {
          "name": "escrow",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  110,
                  105,
                  115,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  101,
                  115,
                  99,
                  114,
                  111,
                  119
                ]
              },
              {
                "kind": "account",
                "path": "escrow.projectId",
                "account": "escrow"
              }
            ]
          }
        },
        {
          "name": "mint"
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  110,
                  105,
                  115,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "escrow"
              }
            ]
          }
        },
        {
          "name": "founderToken",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": []
    },
    {
      "name": "dispute",
      "docs": [
        "Founder or developer freezes the escrow."
      ],
      "discriminator": [
        216,
        92,
        128,
        146,
        202,
        85,
        135,
        73
      ],
      "accounts": [
        {
          "name": "signer",
          "signer": true
        },
        {
          "name": "escrow",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  110,
                  105,
                  115,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  101,
                  115,
                  99,
                  114,
                  111,
                  119
                ]
              },
              {
                "kind": "account",
                "path": "escrow.projectId",
                "account": "escrow"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "fund",
      "docs": [
        "Founder moves the full total into the vault."
      ],
      "discriminator": [
        218,
        188,
        111,
        221,
        152,
        113,
        174,
        7
      ],
      "accounts": [
        {
          "name": "founder",
          "signer": true,
          "relations": [
            "escrow"
          ]
        },
        {
          "name": "escrow",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  110,
                  105,
                  115,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  101,
                  115,
                  99,
                  114,
                  111,
                  119
                ]
              },
              {
                "kind": "account",
                "path": "escrow.projectId",
                "account": "escrow"
              }
            ]
          }
        },
        {
          "name": "mint"
        },
        {
          "name": "founderToken",
          "writable": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  110,
                  105,
                  115,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "escrow"
              }
            ]
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": []
    },
    {
      "name": "hire",
      "docs": [
        "Founder hires a developer."
      ],
      "discriminator": [
        147,
        104,
        157,
        206,
        56,
        175,
        129,
        205
      ],
      "accounts": [
        {
          "name": "founder",
          "signer": true,
          "relations": [
            "escrow"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  110,
                  105,
                  115,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "escrow",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  110,
                  105,
                  115,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  101,
                  115,
                  99,
                  114,
                  111,
                  119
                ]
              },
              {
                "kind": "account",
                "path": "escrow.projectId",
                "account": "escrow"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "developer",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "initConfig",
      "docs": [
        "One-time setup by the program upgrade authority: fee wallet + accepted mint."
      ],
      "discriminator": [
        23,
        235,
        115,
        232,
        168,
        96,
        1,
        231
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  110,
                  105,
                  115,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "program",
          "address": "Hw53K54mLDp6CWGE91vqyNFJ1gc4zgagW6nXwSUsAKGP"
        },
        {
          "name": "programData"
        },
        {
          "name": "mint"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "admin",
          "type": "pubkey"
        },
        {
          "name": "platform",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "initialize",
      "docs": [
        "Founder creates the escrow PDA and its vault PDA."
      ],
      "discriminator": [
        175,
        175,
        109,
        31,
        13,
        152,
        155,
        237
      ],
      "accounts": [
        {
          "name": "founder",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  110,
                  105,
                  115,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "escrow",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  110,
                  105,
                  115,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  101,
                  115,
                  99,
                  114,
                  111,
                  119
                ]
              },
              {
                "kind": "arg",
                "path": "projectId"
              }
            ]
          }
        },
        {
          "name": "vault",
          "docs": [
            "Token account at a PDA address, owned (authority) by the escrow PDA.",
            "No private key exists for either, so only this program can move funds."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  110,
                  105,
                  115,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "escrow"
              }
            ]
          }
        },
        {
          "name": "mint"
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "projectId",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "milestoneCount",
          "type": "u8"
        }
      ]
    },
    {
      "name": "refund",
      "docs": [
        "Founder takes back an unsettled milestone (no fee)."
      ],
      "discriminator": [
        2,
        96,
        183,
        251,
        63,
        208,
        46,
        46
      ],
      "accounts": [
        {
          "name": "founder",
          "signer": true,
          "relations": [
            "escrow"
          ]
        },
        {
          "name": "escrow",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  110,
                  105,
                  115,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  101,
                  115,
                  99,
                  114,
                  111,
                  119
                ]
              },
              {
                "kind": "account",
                "path": "escrow.projectId",
                "account": "escrow"
              }
            ]
          },
          "relations": [
            "milestone"
          ]
        },
        {
          "name": "milestone",
          "writable": true
        },
        {
          "name": "mint"
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  110,
                  105,
                  115,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "escrow"
              }
            ]
          }
        },
        {
          "name": "founderToken",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": []
    },
    {
      "name": "resolve",
      "docs": [
        "Founder and developer together unfreeze the escrow."
      ],
      "discriminator": [
        246,
        150,
        236,
        206,
        108,
        63,
        58,
        10
      ],
      "accounts": [
        {
          "name": "founder",
          "signer": true,
          "relations": [
            "escrow"
          ]
        },
        {
          "name": "developer",
          "signer": true,
          "relations": [
            "escrow"
          ]
        },
        {
          "name": "escrow",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  110,
                  105,
                  115,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  101,
                  115,
                  99,
                  114,
                  111,
                  119
                ]
              },
              {
                "kind": "account",
                "path": "escrow.projectId",
                "account": "escrow"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "submit",
      "docs": [
        "Developer marks a milestone as delivered."
      ],
      "discriminator": [
        88,
        166,
        102,
        181,
        162,
        127,
        170,
        48
      ],
      "accounts": [
        {
          "name": "developer",
          "signer": true,
          "relations": [
            "escrow"
          ]
        },
        {
          "name": "escrow",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  110,
                  105,
                  115,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  101,
                  115,
                  99,
                  114,
                  111,
                  119
                ]
              },
              {
                "kind": "account",
                "path": "escrow.projectId",
                "account": "escrow"
              }
            ]
          },
          "relations": [
            "milestone"
          ]
        },
        {
          "name": "milestone",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "updateConfig",
      "docs": [
        "Admin rotates the fee wallet / accepted mint / admin key. Cannot move funds."
      ],
      "discriminator": [
        29,
        158,
        252,
        191,
        10,
        83,
        219,
        99
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  103,
                  110,
                  105,
                  115,
                  116
                ]
              },
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "mint"
        }
      ],
      "args": [
        {
          "name": "newAdmin",
          "type": "pubkey"
        },
        {
          "name": "newPlatform",
          "type": "pubkey"
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "config",
      "discriminator": [
        155,
        12,
        170,
        224,
        30,
        250,
        204,
        130
      ]
    },
    {
      "name": "escrow",
      "discriminator": [
        31,
        213,
        123,
        187,
        186,
        22,
        218,
        155
      ]
    },
    {
      "name": "milestone",
      "discriminator": [
        38,
        210,
        239,
        177,
        85,
        184,
        10,
        44
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "notFounder",
      "msg": "Signer is not the founder of this escrow"
    },
    {
      "code": 6001,
      "name": "notDeveloper",
      "msg": "Signer is not the hired developer"
    },
    {
      "code": 6002,
      "name": "noDeveloper",
      "msg": "No developer has been hired yet"
    },
    {
      "code": 6003,
      "name": "badEscrowStatus",
      "msg": "Escrow is not in the right status for this action"
    },
    {
      "code": 6004,
      "name": "badMilestoneStatus",
      "msg": "Milestone is not in the right status for this action"
    },
    {
      "code": 6005,
      "name": "badMilestoneCount",
      "msg": "Milestone count must be between 1 and 16"
    },
    {
      "code": 6006,
      "name": "badMilestoneIndex",
      "msg": "Milestones must be added in order, starting at index 0"
    },
    {
      "code": 6007,
      "name": "milestonesIncomplete",
      "msg": "Not every milestone has been added yet"
    },
    {
      "code": 6008,
      "name": "overflow",
      "msg": "Arithmetic overflow"
    },
    {
      "code": 6009,
      "name": "zeroAmount",
      "msg": "Amount must be greater than zero"
    },
    {
      "code": 6010,
      "name": "wrongEscrow",
      "msg": "Milestone does not belong to this escrow"
    },
    {
      "code": 6011,
      "name": "notParty",
      "msg": "Signer is neither the founder nor the developer"
    },
    {
      "code": 6012,
      "name": "invalidDeveloper",
      "msg": "Developer address is not allowed"
    },
    {
      "code": 6013,
      "name": "notAdmin",
      "msg": "Signer is not the config admin"
    },
    {
      "code": 6014,
      "name": "notUpgradeAuthority",
      "msg": "Signer is not the program upgrade authority"
    },
    {
      "code": 6015,
      "name": "wrongMint",
      "msg": "Mint is not the mint accepted by Gnist"
    },
    {
      "code": 6016,
      "name": "invalidAddress",
      "msg": "Address must not be the default pubkey"
    },
    {
      "code": 6017,
      "name": "vaultInsolvent",
      "msg": "Vault balance is lower than the amount still owed"
    }
  ],
  "types": [
    {
      "name": "config",
      "docs": [
        "Program-wide settings. One per program: `[\"gnist\", \"config\"]`."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "version",
            "type": "u8"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "admin",
            "docs": [
              "Can update `platform`, `mint` and `admin`. Cannot touch any escrow or vault."
            ],
            "type": "pubkey"
          },
          {
            "name": "platform",
            "docs": [
              "Wallet that receives the 5% fee (fee goes to this wallet's token account)."
            ],
            "type": "pubkey"
          },
          {
            "name": "mint",
            "docs": [
              "The only mint new escrows may use (USDC)."
            ],
            "type": "pubkey"
          },
          {
            "name": "reserved",
            "docs": [
              "Zeroed space for future fields. See module docs."
            ],
            "type": {
              "array": [
                "u8",
                22
              ]
            }
          }
        ]
      }
    },
    {
      "name": "escrow",
      "docs": [
        "One per project: `[\"gnist\", \"escrow\", project_id]`."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "version",
            "type": "u8"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "vaultBump",
            "type": "u8"
          },
          {
            "name": "status",
            "type": {
              "defined": {
                "name": "escrowStatus"
              }
            }
          },
          {
            "name": "milestoneCount",
            "docs": [
              "Number of milestones the founder declared at `initialize`."
            ],
            "type": "u8"
          },
          {
            "name": "milestonesAdded",
            "docs": [
              "Number of milestone PDAs created so far (must equal `milestone_count` to fund)."
            ],
            "type": "u8"
          },
          {
            "name": "feeBps",
            "docs": [
              "Always `FEE_BPS` (500). Stored so indexers can read it without the program."
            ],
            "type": "u16"
          },
          {
            "name": "founder",
            "type": "pubkey"
          },
          {
            "name": "developer",
            "docs": [
              "`Pubkey::default()` until `hire`."
            ],
            "type": "pubkey"
          },
          {
            "name": "mint",
            "type": "pubkey"
          },
          {
            "name": "vault",
            "type": "pubkey"
          },
          {
            "name": "projectId",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "totalAmount",
            "docs": [
              "Sum of all milestone amounts. This is what `fund` moves into the vault."
            ],
            "type": "u64"
          },
          {
            "name": "releasedAmount",
            "docs": [
              "Gross amount of milestones released (developer payout + platform fee)."
            ],
            "type": "u64"
          },
          {
            "name": "refundedAmount",
            "docs": [
              "Amount of milestones refunded to the founder."
            ],
            "type": "u64"
          },
          {
            "name": "feesPaid",
            "docs": [
              "Total platform fees paid out of this escrow."
            ],
            "type": "u64"
          },
          {
            "name": "createdAt",
            "type": "i64"
          },
          {
            "name": "fundedAt",
            "type": "i64"
          },
          {
            "name": "reserved",
            "docs": [
              "Zeroed space for future fields. See module docs."
            ],
            "type": {
              "array": [
                "u8",
                288
              ]
            }
          }
        ]
      }
    },
    {
      "name": "escrowStatus",
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "created"
          },
          {
            "name": "funded"
          },
          {
            "name": "active"
          },
          {
            "name": "disputed"
          },
          {
            "name": "completed"
          },
          {
            "name": "cancelled"
          }
        ]
      }
    },
    {
      "name": "milestone",
      "docs": [
        "One per milestone: `[\"gnist\", \"milestone\", escrow, index]`."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "version",
            "type": "u8"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "index",
            "type": "u8"
          },
          {
            "name": "status",
            "type": {
              "defined": {
                "name": "milestoneStatus"
              }
            }
          },
          {
            "name": "escrow",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "submittedAt",
            "type": "i64"
          },
          {
            "name": "settledAt",
            "docs": [
              "When the milestone was released or refunded."
            ],
            "type": "i64"
          },
          {
            "name": "reserved",
            "docs": [
              "Zeroed space for future fields (e.g. a deliverable hash). See module docs."
            ],
            "type": {
              "array": [
                "u8",
                188
              ]
            }
          }
        ]
      }
    },
    {
      "name": "milestoneStatus",
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "pending"
          },
          {
            "name": "submitted"
          },
          {
            "name": "released"
          },
          {
            "name": "refunded"
          }
        ]
      }
    }
  ],
  "constants": [
    {
      "name": "accountVersion",
      "docs": [
        "Current on-chain layout version written into every account this program creates.",
        "A future program version bumps this when it starts using bytes from `reserved`."
      ],
      "type": "u8",
      "value": "1"
    },
    {
      "name": "configSeed",
      "docs": [
        "`[\"gnist\", \"config\"]` — singleton holding the fee wallet and the accepted mint."
      ],
      "type": "bytes",
      "value": "[99, 111, 110, 102, 105, 103]"
    },
    {
      "name": "escrowSeed",
      "docs": [
        "`[\"gnist\", \"escrow\", project_id]`"
      ],
      "type": "bytes",
      "value": "[101, 115, 99, 114, 111, 119]"
    },
    {
      "name": "feeBps",
      "docs": [
        "Platform fee, fixed at 5%. No instruction can change it."
      ],
      "type": "u16",
      "value": "500"
    },
    {
      "name": "gnistSeed",
      "docs": [
        "Namespace prefix shared by every Gnist PDA. Keeps our addresses from ever",
        "colliding with another program's seed scheme."
      ],
      "type": "bytes",
      "value": "[103, 110, 105, 115, 116]"
    },
    {
      "name": "maxMilestones",
      "docs": [
        "Upper bound on milestones per escrow. Milestones live in their own PDAs, so",
        "this cap never affects the size of the escrow account."
      ],
      "type": "u8",
      "value": "16"
    },
    {
      "name": "milestoneSeed",
      "docs": [
        "`[\"gnist\", \"milestone\", escrow, index]`"
      ],
      "type": "bytes",
      "value": "[109, 105, 108, 101, 115, 116, 111, 110, 101]"
    },
    {
      "name": "vaultSeed",
      "docs": [
        "`[\"gnist\", \"vault\", escrow]` — SPL token account whose authority is the escrow PDA."
      ],
      "type": "bytes",
      "value": "[118, 97, 117, 108, 116]"
    }
  ]
};
