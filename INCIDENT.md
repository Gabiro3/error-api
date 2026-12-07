<!-- { schemaVersion: 2 }
{ schemaVersion: { $exists: false } }
[{ $match: { schemaVersion: { $exists: false } } },
 { $lookup: { from: 'logs', localField: '_id', foreignField: 'legacyId', as: 'twin' } },
 { $match: { 'twin.0': { $exists: true } } },
 { $count: 'v1WithV2Twin' }]
{ schemaVersion: { $exists: false }, ts: { $not: /^[0-9]{4}-[0-9]{2}-[0-9]{2}T/ } }
[{ $match: { schemaVersion: { $exists: false }, ts: { $not: /^[0-9]{4}-[0-9]{2}-[0-9]{2}T/ } } },
 { $project: { ts: 1, idDate: { $toDate: '$_id' } } },
 { $limit: 5 }] -->