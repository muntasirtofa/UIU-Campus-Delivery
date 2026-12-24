# 3. Roles and Permissions

| Capability | Customer | Partner | Admin |
|---|:-:|:-:|:-:|
| Create, track, cancel own deliveries | ✓ | ✓ | – |
| See handover codes | own request | never | never |
| See recipient phone and room | own request | only while assigned | ✓ |
| Browse marketplace, accept, hold | – | approved + online | – |
| Accept own request | – | blocked in the database | – |
| Top up customer wallet | ✓ | ✓ | records desk cash |
| Withdraw earnings | – | ✓ | approves, never their own |
| Post in the community | – | ✓ | ✓ + announcements |
| Assign, reassign, settle disputes | – | – | ✓ |
| Change pricing, dispatch, campus | – | – | ✓, audited |

`users.role` is `member` or `admin`. Partner access is not a role: it comes from `delivery_partners.status = 'approved'`, so suspending a partner never locks them out of their own customer history or wallet. The first admin is promoted from the command line; no API can do it.
