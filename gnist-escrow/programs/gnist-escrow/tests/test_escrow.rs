//! End-to-end tests for the Gnist escrow program, run against the compiled `.so`
//! inside LiteSVM. Build first: `anchor build` (or `cargo build-sbf`), then `cargo test`.

use {
    anchor_lang::{
        prelude::Pubkey,
        solana_program::{instruction::Instruction, system_program},
        AccountDeserialize, InstructionData, ToAccountMetas,
    },
    anchor_spl::token::spl_token,
    gnist_escrow::{
        accounts as acc, instruction as ix, Config, Escrow, EscrowStatus, Milestone,
        MilestoneStatus, CONFIG_ACCOUNT_SIZE, CONFIG_SEED, ESCROW_ACCOUNT_SIZE, ESCROW_SEED,
        GNIST_SEED, MILESTONE_ACCOUNT_SIZE, MILESTONE_SEED, VAULT_SEED,
    },
    litesvm::LiteSVM,
    solana_account::Account,
    solana_keypair::Keypair,
    solana_message::{Message, VersionedMessage},
    solana_program_option::COption,
    solana_program_pack::Pack,
    solana_signer::Signer,
    solana_transaction::versioned::VersionedTransaction,
};

const USDC: u64 = 1_000_000; // 6 decimals
const LOADER_V3: Pubkey = anchor_lang::solana_program::bpf_loader_upgradeable::ID;

struct Env {
    svm: LiteSVM,
    program_id: Pubkey,
    upgrade_authority: Keypair,
    platform: Keypair,
    mint: Pubkey,
    founder: Keypair,
    developer: Keypair,
    founder_token: Pubkey,
    developer_token: Pubkey,
    platform_token: Pubkey,
    config: Pubkey,
}

// ---------------------------------------------------------------- helpers ---

fn pda(seeds: &[&[u8]], program_id: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(seeds, program_id)
}

fn put_mint(svm: &mut LiteSVM, address: Pubkey, authority: Pubkey) {
    let mut data = vec![0u8; spl_token::state::Mint::LEN];
    spl_token::state::Mint {
        mint_authority: COption::Some(authority),
        supply: 1_000_000 * USDC,
        decimals: 6,
        is_initialized: true,
        freeze_authority: COption::None,
    }
    .pack_into_slice(&mut data);
    svm.set_account(
        address,
        Account {
            lamports: 1_000_000_000,
            data,
            owner: spl_token::ID,
            executable: false,
            rent_epoch: 0,
        },
    )
    .unwrap();
}

fn put_token_account(svm: &mut LiteSVM, mint: Pubkey, owner: Pubkey, amount: u64) -> Pubkey {
    let address = Pubkey::new_unique();
    let mut data = vec![0u8; spl_token::state::Account::LEN];
    spl_token::state::Account {
        mint,
        owner,
        amount,
        delegate: COption::None,
        state: spl_token::state::AccountState::Initialized,
        is_native: COption::None,
        delegated_amount: 0,
        close_authority: COption::None,
    }
    .pack_into_slice(&mut data);
    svm.set_account(
        address,
        Account {
            lamports: 1_000_000_000,
            data,
            owner: spl_token::ID,
            executable: false,
            rent_epoch: 0,
        },
    )
    .unwrap();
    address
}

fn token_balance(svm: &LiteSVM, address: &Pubkey) -> u64 {
    let account = svm.get_account(address).unwrap();
    spl_token::state::Account::unpack(&account.data).unwrap().amount
}

/// LiteSVM deploys with no upgrade authority; write one into ProgramData so
/// `init_config`'s upgrade-authority gate can be exercised.
fn set_upgrade_authority(svm: &mut LiteSVM, program_id: &Pubkey, authority: &Pubkey) -> Pubkey {
    let (program_data, _) = Pubkey::find_program_address(&[program_id.as_ref()], &LOADER_V3);
    let mut account = svm.get_account(&program_data).unwrap();
    // UpgradeableLoaderState::ProgramData = u32 tag(3) | u64 slot | Option<Pubkey>
    assert_eq!(&account.data[0..4], &3u32.to_le_bytes());
    account.data[12] = 1;
    account.data[13..45].copy_from_slice(authority.as_ref());
    svm.set_account(program_data, account).unwrap();
    program_data
}

fn send(svm: &mut LiteSVM, ixs: &[Instruction], payer: &Keypair, signers: &[&Keypair]) -> Result<(), String> {
    svm.expire_blockhash();
    let blockhash = svm.latest_blockhash();
    let msg = Message::new_with_blockhash(ixs, Some(&payer.pubkey()), &blockhash);
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), signers).unwrap();
    svm.send_transaction(tx)
        .map(|_| ())
        .map_err(|e| format!("{:?}\n{}", e.err, e.meta.logs.join("\n")))
}

fn expect_err(result: Result<(), String>, needle: &str) {
    match result {
        Ok(()) => panic!("expected failure containing `{needle}`, but tx succeeded"),
        Err(logs) => assert!(logs.contains(needle), "expected `{needle}` in:\n{logs}"),
    }
}

fn fetch<T: AccountDeserialize>(svm: &LiteSVM, address: &Pubkey) -> T {
    let account = svm.get_account(address).unwrap();
    T::try_deserialize(&mut account.data.as_slice()).unwrap()
}

fn setup() -> Env {
    let program_id = gnist_escrow::id();
    let mut svm = LiteSVM::new();
    let bytes = include_bytes!(concat!(env!("CARGO_TARGET_TMPDIR"), "/../deploy/gnist_escrow.so"));
    svm.add_program(program_id, bytes).unwrap();

    let upgrade_authority = Keypair::new();
    let platform = Keypair::new();
    let founder = Keypair::new();
    let developer = Keypair::new();
    for k in [&upgrade_authority, &platform, &founder, &developer] {
        svm.airdrop(&k.pubkey(), 10_000_000_000).unwrap();
    }

    let mint = Pubkey::new_unique();
    put_mint(&mut svm, mint, upgrade_authority.pubkey());
    let founder_token = put_token_account(&mut svm, mint, founder.pubkey(), 10_000 * USDC);
    let developer_token = put_token_account(&mut svm, mint, developer.pubkey(), 0);
    let platform_token = put_token_account(&mut svm, mint, platform.pubkey(), 0);

    let program_data = set_upgrade_authority(&mut svm, &program_id, &upgrade_authority.pubkey());
    let (config, _) = pda(&[GNIST_SEED, CONFIG_SEED], &program_id);

    let init = Instruction::new_with_bytes(
        program_id,
        &ix::InitConfig { admin: upgrade_authority.pubkey(), platform: platform.pubkey() }.data(),
        acc::InitConfig {
            authority: upgrade_authority.pubkey(),
            config,
            program: program_id,
            program_data,
            mint,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    );
    send(&mut svm, &[init], &upgrade_authority, &[&upgrade_authority]).unwrap();

    Env {
        svm,
        program_id,
        upgrade_authority,
        platform,
        mint,
        founder,
        developer,
        founder_token,
        developer_token,
        platform_token,
        config,
    }
}

struct Project {
    escrow: Pubkey,
    vault: Pubkey,
    milestones: Vec<Pubkey>,
}

impl Env {
    fn escrow_addrs(&self, project_id: [u8; 32]) -> (Pubkey, Pubkey) {
        let (escrow, _) = pda(&[GNIST_SEED, ESCROW_SEED, &project_id], &self.program_id);
        let (vault, _) = pda(&[GNIST_SEED, VAULT_SEED, escrow.as_ref()], &self.program_id);
        (escrow, vault)
    }

    fn milestone_addr(&self, escrow: &Pubkey, index: u8) -> Pubkey {
        pda(&[GNIST_SEED, MILESTONE_SEED, escrow.as_ref(), &[index]], &self.program_id).0
    }

    fn initialize_ix(&self, project_id: [u8; 32], count: u8, mint: Pubkey) -> Instruction {
        let (escrow, vault) = self.escrow_addrs(project_id);
        Instruction::new_with_bytes(
            self.program_id,
            &ix::Initialize { project_id, milestone_count: count }.data(),
            acc::Initialize {
                founder: self.founder.pubkey(),
                config: self.config,
                escrow,
                vault,
                mint,
                token_program: spl_token::ID,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        )
    }

    fn add_milestone_ix(&self, escrow: Pubkey, index: u8, pda_index: u8, amount: u64) -> Instruction {
        Instruction::new_with_bytes(
            self.program_id,
            &ix::AddMilestone { index, amount }.data(),
            acc::AddMilestone {
                founder: self.founder.pubkey(),
                escrow,
                milestone: self.milestone_addr(&escrow, pda_index),
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        )
    }

    fn fund_ix(&self, p: &Project) -> Instruction {
        Instruction::new_with_bytes(
            self.program_id,
            &ix::Fund {}.data(),
            acc::Fund {
                founder: self.founder.pubkey(),
                escrow: p.escrow,
                mint: self.mint,
                founder_token: self.founder_token,
                vault: p.vault,
                token_program: spl_token::ID,
            }
            .to_account_metas(None),
        )
    }

    fn hire_ix(&self, p: &Project, signer: Pubkey, developer: Pubkey) -> Instruction {
        Instruction::new_with_bytes(
            self.program_id,
            &ix::Hire { developer }.data(),
            acc::Hire { founder: signer, config: self.config, escrow: p.escrow }.to_account_metas(None),
        )
    }

    fn submit_ix(&self, p: &Project, signer: Pubkey, i: usize) -> Instruction {
        Instruction::new_with_bytes(
            self.program_id,
            &ix::Submit {}.data(),
            acc::Submit { developer: signer, escrow: p.escrow, milestone: p.milestones[i] }
                .to_account_metas(None),
        )
    }

    fn approve_ix(&self, p: &Project, signer: Pubkey, i: usize) -> Instruction {
        Instruction::new_with_bytes(
            self.program_id,
            &ix::Approve {}.data(),
            acc::Approve {
                founder: signer,
                config: self.config,
                escrow: p.escrow,
                milestone: p.milestones[i],
                mint: self.mint,
                vault: p.vault,
                developer_token: self.developer_token,
                platform_token: self.platform_token,
                token_program: spl_token::ID,
            }
            .to_account_metas(None),
        )
    }

    fn refund_ix(&self, p: &Project, i: usize) -> Instruction {
        Instruction::new_with_bytes(
            self.program_id,
            &ix::Refund {}.data(),
            acc::Refund {
                founder: self.founder.pubkey(),
                escrow: p.escrow,
                milestone: p.milestones[i],
                mint: self.mint,
                vault: p.vault,
                founder_token: self.founder_token,
                token_program: spl_token::ID,
            }
            .to_account_metas(None),
        )
    }

    fn cancel_ix(&self, p: &Project) -> Instruction {
        Instruction::new_with_bytes(
            self.program_id,
            &ix::CancelOffer {}.data(),
            acc::CancelOffer {
                founder: self.founder.pubkey(),
                escrow: p.escrow,
                mint: self.mint,
                vault: p.vault,
                founder_token: self.founder_token,
                token_program: spl_token::ID,
            }
            .to_account_metas(None),
        )
    }

    fn dispute_ix(&self, p: &Project, signer: Pubkey) -> Instruction {
        Instruction::new_with_bytes(
            self.program_id,
            &ix::Dispute {}.data(),
            acc::Dispute { signer, escrow: p.escrow }.to_account_metas(None),
        )
    }

    fn resolve_ix(&self, p: &Project) -> Instruction {
        Instruction::new_with_bytes(
            self.program_id,
            &ix::Resolve {}.data(),
            acc::Resolve {
                founder: self.founder.pubkey(),
                developer: self.developer.pubkey(),
                escrow: p.escrow,
            }
            .to_account_metas(None),
        )
    }

    fn founder_send(&mut self, ixs: &[Instruction]) -> Result<(), String> {
        let founder = self.founder.insecure_clone();
        send(&mut self.svm, ixs, &founder, &[&founder])
    }

    fn developer_send(&mut self, ixs: &[Instruction]) -> Result<(), String> {
        let developer = self.developer.insecure_clone();
        send(&mut self.svm, ixs, &developer, &[&developer])
    }

    /// initialize + add every milestone (+ optionally fund).
    fn create_project(&mut self, seed: u8, amounts: &[u64], fund: bool) -> Project {
        let project_id = [seed; 32];
        let (escrow, vault) = self.escrow_addrs(project_id);
        let init = self.initialize_ix(project_id, amounts.len() as u8, self.mint);
        self.founder_send(&[init]).unwrap();
        let mut milestones = vec![];
        for (i, amount) in amounts.iter().enumerate() {
            let add = self.add_milestone_ix(escrow, i as u8, i as u8, *amount);
            self.founder_send(&[add]).unwrap();
            milestones.push(self.milestone_addr(&escrow, i as u8));
        }
        let p = Project { escrow, vault, milestones };
        if fund {
            let f = self.fund_ix(&p);
            self.founder_send(&[f]).unwrap();
        }
        p
    }

    fn escrow(&self, p: &Project) -> Escrow {
        fetch(&self.svm, &p.escrow)
    }
}

// ------------------------------------------------------------------ tests ---

#[test]
fn pdas_use_canonical_bumps_and_fixed_future_proof_sizes() {
    let mut env = setup();
    let p = env.create_project(1, &[100 * USDC, 200 * USDC], true);

    // Account sizes are fixed up front (reserved padding) — never need realloc.
    assert_eq!(env.svm.get_account(&env.config).unwrap().data.len(), CONFIG_ACCOUNT_SIZE);
    assert_eq!(env.svm.get_account(&p.escrow).unwrap().data.len(), ESCROW_ACCOUNT_SIZE);
    assert_eq!(env.svm.get_account(&p.milestones[0]).unwrap().data.len(), MILESTONE_ACCOUNT_SIZE);

    // Stored bumps are the canonical ones.
    let config: Config = fetch(&env.svm, &env.config);
    assert_eq!(config.bump, pda(&[GNIST_SEED, CONFIG_SEED], &env.program_id).1);
    assert_eq!(config.platform, env.platform.pubkey());
    assert_eq!(config.version, 1);

    let escrow = env.escrow(&p);
    assert_eq!(escrow.bump, pda(&[GNIST_SEED, ESCROW_SEED, &[1u8; 32]], &env.program_id).1);
    assert_eq!(escrow.vault_bump, pda(&[GNIST_SEED, VAULT_SEED, p.escrow.as_ref()], &env.program_id).1);
    assert_eq!(escrow.vault, p.vault);
    assert_eq!(escrow.version, 1);
    assert!(escrow.reserved.iter().all(|b| *b == 0));

    let m: Milestone = fetch(&env.svm, &p.milestones[1]);
    assert_eq!(m.bump, pda(&[GNIST_SEED, MILESTONE_SEED, p.escrow.as_ref(), &[1]], &env.program_id).1);
    assert!(m.reserved.iter().all(|b| *b == 0));

    // Vault is a token account owned by the token program, authority = escrow PDA.
    let vault = spl_token::state::Account::unpack(&env.svm.get_account(&p.vault).unwrap().data).unwrap();
    assert_eq!(vault.owner, p.escrow);
}

#[test]
fn full_happy_path_pays_95_5_and_completes() {
    let mut env = setup();
    let amounts = [100 * USDC, 200 * USDC, 300 * USDC];
    let p = env.create_project(2, &amounts, false);
    assert_eq!(env.escrow(&p).total_amount, 600 * USDC);

    let fund = env.fund_ix(&p);
    env.founder_send(&[fund]).unwrap();
    assert_eq!(token_balance(&env.svm, &env.founder_token), 9_400 * USDC);
    assert_eq!(token_balance(&env.svm, &p.vault), 600 * USDC);
    assert_eq!(env.escrow(&p).status, EscrowStatus::Funded);

    let hire = env.hire_ix(&p, env.founder.pubkey(), env.developer.pubkey());
    env.founder_send(&[hire]).unwrap();
    assert_eq!(env.escrow(&p).status, EscrowStatus::Active);
    assert_eq!(env.escrow(&p).developer, env.developer.pubkey());

    for i in 0..3 {
        let submit = env.submit_ix(&p, env.developer.pubkey(), i);
        env.developer_send(&[submit]).unwrap();
        let m: Milestone = fetch(&env.svm, &p.milestones[i]);
        assert_eq!(m.status, MilestoneStatus::Submitted);

        let approve = env.approve_ix(&p, env.founder.pubkey(), i);
        env.founder_send(&[approve]).unwrap();
        let m: Milestone = fetch(&env.svm, &p.milestones[i]);
        assert_eq!(m.status, MilestoneStatus::Released);
    }

    assert_eq!(token_balance(&env.svm, &env.developer_token), 570 * USDC); // 95%
    assert_eq!(token_balance(&env.svm, &env.platform_token), 30 * USDC); // 5%
    assert_eq!(token_balance(&env.svm, &p.vault), 0);
    let escrow = env.escrow(&p);
    assert_eq!(escrow.status, EscrowStatus::Completed);
    assert_eq!(escrow.released_amount, 600 * USDC);
    assert_eq!(escrow.fees_paid, 30 * USDC);
}

#[test]
fn second_approve_on_same_milestone_fails() {
    let mut env = setup();
    let p = env.create_project(3, &[100 * USDC, 100 * USDC], true);
    let hire = env.hire_ix(&p, env.founder.pubkey(), env.developer.pubkey());
    env.founder_send(&[hire]).unwrap();
    let submit = env.submit_ix(&p, env.developer.pubkey(), 0);
    env.developer_send(&[submit]).unwrap();
    let approve = env.approve_ix(&p, env.founder.pubkey(), 0);
    env.founder_send(&[approve.clone()]).unwrap();
    expect_err(env.founder_send(&[approve]), "BadMilestoneStatus");
    assert_eq!(token_balance(&env.svm, &env.developer_token), 95 * USDC);
}

#[test]
fn only_founder_approves_and_only_developer_submits() {
    let mut env = setup();
    let p = env.create_project(4, &[100 * USDC], true);
    let hire = env.hire_ix(&p, env.founder.pubkey(), env.developer.pubkey());
    env.founder_send(&[hire]).unwrap();

    // Founder cannot submit on the developer's behalf.
    let bad_submit = env.submit_ix(&p, env.founder.pubkey(), 0);
    expect_err(env.founder_send(&[bad_submit]), "NotDeveloper");

    let submit = env.submit_ix(&p, env.developer.pubkey(), 0);
    env.developer_send(&[submit]).unwrap();

    // Developer cannot approve their own milestone.
    let bad_approve = env.approve_ix(&p, env.developer.pubkey(), 0);
    expect_err(env.developer_send(&[bad_approve]), "NotFounder");
    assert_eq!(token_balance(&env.svm, &env.developer_token), 0);
}

#[test]
fn approve_requires_submission() {
    let mut env = setup();
    let p = env.create_project(5, &[100 * USDC], true);
    let hire = env.hire_ix(&p, env.founder.pubkey(), env.developer.pubkey());
    env.founder_send(&[hire]).unwrap();
    let approve = env.approve_ix(&p, env.founder.pubkey(), 0);
    expect_err(env.founder_send(&[approve]), "BadMilestoneStatus");
}

#[test]
fn refund_before_hire_returns_full_amount_without_fee() {
    let mut env = setup();
    let p = env.create_project(6, &[100 * USDC, 50 * USDC], true);
    let refund = env.refund_ix(&p, 0);
    env.founder_send(&[refund]).unwrap();
    assert_eq!(token_balance(&env.svm, &env.founder_token), 9_950 * USDC);
    assert_eq!(token_balance(&env.svm, &env.platform_token), 0);
    assert_eq!(env.escrow(&p).status, EscrowStatus::Funded);

    let refund = env.refund_ix(&p, 1);
    env.founder_send(&[refund]).unwrap();
    assert_eq!(token_balance(&env.svm, &env.founder_token), 10_000 * USDC);
    assert_eq!(env.escrow(&p).status, EscrowStatus::Completed);
}

#[test]
fn cancel_offer_after_funding_returns_everything_and_closes_vault() {
    let mut env = setup();
    let p = env.create_project(7, &[100 * USDC, 200 * USDC], true);
    let founder_lamports_before = env.svm.get_account(&env.founder.pubkey()).unwrap().lamports;

    let cancel = env.cancel_ix(&p);
    env.founder_send(&[cancel]).unwrap();

    assert_eq!(token_balance(&env.svm, &env.founder_token), 10_000 * USDC);
    assert_eq!(token_balance(&env.svm, &env.platform_token), 0);
    // Vault closed; its rent went back to the founder (minus the tx fee).
    assert!(env.svm.get_account(&p.vault).map_or(true, |a| a.lamports == 0));
    assert!(env.svm.get_account(&env.founder.pubkey()).unwrap().lamports > founder_lamports_before);

    let escrow = env.escrow(&p);
    assert_eq!(escrow.status, EscrowStatus::Cancelled);
    assert_eq!(escrow.refunded_amount, 300 * USDC);

    // Nothing else works on a cancelled offer.
    let hire = env.hire_ix(&p, env.founder.pubkey(), env.developer.pubkey());
    expect_err(env.founder_send(&[hire]), "BadEscrowStatus");
    let cancel = env.cancel_ix(&p);
    expect_err(env.founder_send(&[cancel]), "");
}

#[test]
fn cancel_offer_before_funding_works() {
    let mut env = setup();
    let p = env.create_project(8, &[100 * USDC], false);
    let cancel = env.cancel_ix(&p);
    env.founder_send(&[cancel]).unwrap();
    let escrow = env.escrow(&p);
    assert_eq!(escrow.status, EscrowStatus::Cancelled);
    assert_eq!(escrow.refunded_amount, 0);
    assert_eq!(token_balance(&env.svm, &env.founder_token), 10_000 * USDC);
}

#[test]
fn cancel_offer_blocked_after_hire_and_for_non_founder() {
    let mut env = setup();
    let p = env.create_project(9, &[100 * USDC], true);

    // A stranger cannot cancel.
    let stranger = Keypair::new();
    env.svm.airdrop(&stranger.pubkey(), 1_000_000_000).unwrap();
    let mut cancel = env.cancel_ix(&p);
    cancel.accounts[0].pubkey = stranger.pubkey();
    expect_err(send(&mut env.svm, &[cancel], &stranger, &[&stranger]), "NotFounder");

    let hire = env.hire_ix(&p, env.founder.pubkey(), env.developer.pubkey());
    env.founder_send(&[hire]).unwrap();
    let cancel = env.cancel_ix(&p);
    expect_err(env.founder_send(&[cancel]), "BadEscrowStatus");
    assert_eq!(token_balance(&env.svm, &p.vault), 100 * USDC);
}

#[test]
fn dispute_freezes_then_refund_or_joint_resolve() {
    let mut env = setup();
    let p = env.create_project(10, &[100 * USDC, 100 * USDC], true);
    let hire = env.hire_ix(&p, env.founder.pubkey(), env.developer.pubkey());
    env.founder_send(&[hire]).unwrap();
    let submit = env.submit_ix(&p, env.developer.pubkey(), 0);
    env.developer_send(&[submit]).unwrap();

    // Refund is not allowed while Active.
    let refund = env.refund_ix(&p, 1);
    expect_err(env.founder_send(&[refund]), "BadEscrowStatus");

    let dispute = env.dispute_ix(&p, env.developer.pubkey());
    env.developer_send(&[dispute]).unwrap();
    assert_eq!(env.escrow(&p).status, EscrowStatus::Disputed);

    // Frozen: no approvals.
    let approve = env.approve_ix(&p, env.founder.pubkey(), 0);
    expect_err(env.founder_send(&[approve]), "BadEscrowStatus");

    // Founder can refund the unsubmitted milestone during the dispute.
    let refund = env.refund_ix(&p, 1);
    env.founder_send(&[refund]).unwrap();

    // Resolve needs both signatures.
    let resolve = env.resolve_ix(&p);
    let founder = env.founder.insecure_clone();
    let developer = env.developer.insecure_clone();
    send(&mut env.svm, &[resolve], &founder, &[&founder, &developer]).unwrap();
    assert_eq!(env.escrow(&p).status, EscrowStatus::Active);

    let approve = env.approve_ix(&p, env.founder.pubkey(), 0);
    env.founder_send(&[approve]).unwrap();
    assert_eq!(env.escrow(&p).status, EscrowStatus::Completed);
    assert_eq!(token_balance(&env.svm, &env.developer_token), 95 * USDC);
}

#[test]
fn stranger_cannot_dispute() {
    let mut env = setup();
    let p = env.create_project(11, &[100 * USDC], true);
    let hire = env.hire_ix(&p, env.founder.pubkey(), env.developer.pubkey());
    env.founder_send(&[hire]).unwrap();
    let stranger = Keypair::new();
    env.svm.airdrop(&stranger.pubkey(), 1_000_000_000).unwrap();
    let dispute = env.dispute_ix(&p, stranger.pubkey());
    expect_err(send(&mut env.svm, &[dispute], &stranger, &[&stranger]), "NotParty");
}

#[test]
fn milestones_must_be_sequential_and_complete_before_funding() {
    let mut env = setup();
    let project_id = [12u8; 32];
    let (escrow, vault) = env.escrow_addrs(project_id);
    let init = env.initialize_ix(project_id, 2, env.mint);
    env.founder_send(&[init]).unwrap();

    // Skipping index 0 fails.
    let skip = env.add_milestone_ix(escrow, 1, 0, 10 * USDC);
    expect_err(env.founder_send(&[skip]), "BadMilestoneIndex");
    // Zero amount fails.
    let zero = env.add_milestone_ix(escrow, 0, 0, 0);
    expect_err(env.founder_send(&[zero]), "ZeroAmount");

    let add0 = env.add_milestone_ix(escrow, 0, 0, 10 * USDC);
    env.founder_send(&[add0]).unwrap();

    let p = Project { escrow, vault, milestones: vec![] };
    let fund = env.fund_ix(&p);
    expect_err(env.founder_send(&[fund]), "MilestonesIncomplete");

    // Too many milestones fails.
    let add1 = env.add_milestone_ix(escrow, 1, 1, 10 * USDC);
    env.founder_send(&[add1]).unwrap();
    let add2 = env.add_milestone_ix(escrow, 2, 2, 10 * USDC);
    expect_err(env.founder_send(&[add2]), "BadMilestoneIndex");
}

#[test]
fn bad_milestone_count_and_wrong_mint_rejected() {
    let mut env = setup();
    let zero = env.initialize_ix([13u8; 32], 0, env.mint);
    expect_err(env.founder_send(&[zero]), "BadMilestoneCount");
    let too_many = env.initialize_ix([13u8; 32], 17, env.mint);
    expect_err(env.founder_send(&[too_many]), "BadMilestoneCount");

    let fake_mint = Pubkey::new_unique();
    put_mint(&mut env.svm, fake_mint, env.founder.pubkey());
    let wrong = env.initialize_ix([14u8; 32], 1, fake_mint);
    expect_err(env.founder_send(&[wrong]), "WrongMint");
}

#[test]
fn hire_rejects_invalid_developers() {
    let mut env = setup();
    let p = env.create_project(15, &[100 * USDC], true);
    for bad in [Pubkey::default(), env.founder.pubkey(), env.platform.pubkey(), p.vault, p.escrow] {
        let hire = env.hire_ix(&p, env.founder.pubkey(), bad);
        expect_err(env.founder_send(&[hire]), "InvalidDeveloper");
    }
}

#[test]
fn approve_rejects_wrong_fee_account() {
    let mut env = setup();
    let p = env.create_project(16, &[100 * USDC], true);
    let hire = env.hire_ix(&p, env.founder.pubkey(), env.developer.pubkey());
    env.founder_send(&[hire]).unwrap();
    let submit = env.submit_ix(&p, env.developer.pubkey(), 0);
    env.developer_send(&[submit]).unwrap();

    // Founder tries to route the 5% fee to their own token account.
    let mut approve = env.approve_ix(&p, env.founder.pubkey(), 0);
    let platform_idx = approve.accounts.iter().position(|m| m.pubkey == env.platform_token).unwrap();
    approve.accounts[platform_idx].pubkey = env.founder_token;
    expect_err(env.founder_send(&[approve]), "ConstraintTokenOwner");
}

#[test]
fn only_upgrade_authority_can_init_config() {
    let program_id = gnist_escrow::id();
    let mut svm = LiteSVM::new();
    let bytes = include_bytes!(concat!(env!("CARGO_TARGET_TMPDIR"), "/../deploy/gnist_escrow.so"));
    svm.add_program(program_id, bytes).unwrap();
    let real_authority = Keypair::new();
    let attacker = Keypair::new();
    svm.airdrop(&attacker.pubkey(), 1_000_000_000).unwrap();
    let mint = Pubkey::new_unique();
    put_mint(&mut svm, mint, attacker.pubkey());
    let program_data = set_upgrade_authority(&mut svm, &program_id, &real_authority.pubkey());
    let (config, _) = pda(&[GNIST_SEED, CONFIG_SEED], &program_id);

    let init = Instruction::new_with_bytes(
        program_id,
        &ix::InitConfig { admin: attacker.pubkey(), platform: attacker.pubkey() }.data(),
        acc::InitConfig {
            authority: attacker.pubkey(),
            config,
            program: program_id,
            program_data,
            mint,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    );
    expect_err(send(&mut svm, &[init], &attacker, &[&attacker]), "NotUpgradeAuthority");
}

#[test]
fn admin_can_rotate_platform_wallet() {
    let mut env = setup();
    let new_platform = Keypair::new();
    let update = Instruction::new_with_bytes(
        env.program_id,
        &ix::UpdateConfig { new_admin: env.upgrade_authority.pubkey(), new_platform: new_platform.pubkey() }.data(),
        acc::UpdateConfig { admin: env.upgrade_authority.pubkey(), config: env.config, mint: env.mint }
            .to_account_metas(None),
    );
    // Non-admin is rejected.
    let mut bad = update.clone();
    bad.accounts[0].pubkey = env.founder.pubkey();
    expect_err(env.founder_send(&[bad]), "NotAdmin");

    let admin = env.upgrade_authority.insecure_clone();
    send(&mut env.svm, &[update], &admin, &[&admin]).unwrap();
    let config: Config = fetch(&env.svm, &env.config);
    assert_eq!(config.platform, new_platform.pubkey());
}
