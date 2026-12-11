import { db } from "@gedflow/db";
import { dateValue, image, person, personEvent, personImage, personName, relationship, relationshipChild, relationshipPerson, researchNote, researchMedia } from "@gedflow/db/schema/genealogy";
import { and, eq, inArray } from "drizzle-orm";
import { isDeepStrictEqual } from "node:util";
import type { CanonicalDocument } from "./tree-document";
import { isPersonLifeStatus } from '../domain/person-life-status';
import { collectTreeDateIds, removeUnreferencedDates } from './date-cleanup';
export async function syncNormalizedTree(transaction: Parameters<Parameters<typeof db.transaction>[0]>[0], treeId: string, document: CanonicalDocument, previous?: CanonicalDocument) {
    const oldDateIds = await collectTreeDateIds(transaction, treeId);
    const peopleBefore = new Map(previous?.people.map(item => [item.id, item]));
    const peopleAfter = new Map(document.people.map(item => [item.id, item]));
    const relationshipsBefore = new Map(previous?.relationships.map(item => [item.id, item]));
    const relationshipsAfter = new Map(document.relationships.map(item => [item.id, item]));
    const changedPeople = document.people.filter(item => !isDeepStrictEqual(item, peopleBefore.get(item.id)));
    const changedRelationships = document.relationships.filter(item => !isDeepStrictEqual(item, relationshipsBefore.get(item.id)));
    const removedRelationshipIds = (previous?.relationships || []).filter(item => !isDeepStrictEqual(item, relationshipsAfter.get(item.id))).map(item => `${treeId}:relationship:${item.id}`);
    const imagesChanged = !isDeepStrictEqual(previous?.images || [], document.images);
    const oldRelationships = removedRelationshipIds.length ? await transaction.select({ id: relationship.id }).from(relationship).where(and(eq(relationship.treeId, treeId), inArray(relationship.id, removedRelationshipIds))) : [];
    const oldImages = imagesChanged ? await transaction.select({ id: image.id }).from(image).where(eq(image.treeId, treeId)) : [];
    if (oldRelationships.length) {
        const ids = oldRelationships.map(row => row.id);
        await transaction.delete(relationshipPerson).where(inArray(relationshipPerson.relationshipId, ids));
        await transaction.delete(relationshipChild).where(inArray(relationshipChild.relationshipId, ids));
        await transaction.delete(relationship).where(inArray(relationship.id, ids));
    }
    if (oldImages.length) {
        const ids = oldImages.map(row => row.id);
        await transaction.delete(personImage).where(inArray(personImage.imageId, ids));
        await transaction.delete(image).where(inArray(image.id, ids));
    }
    const removedPeople = (previous?.people || []).filter(item => !peopleAfter.has(item.id)).map(item => `${treeId}:person:${item.id}`);
    if (removedPeople.length) {
        await transaction.delete(personName).where(inArray(personName.personId, removedPeople));
        await transaction.delete(personEvent).where(inArray(personEvent.personId, removedPeople));
        await transaction.delete(personImage).where(inArray(personImage.personId, removedPeople));
        await transaction.delete(person).where(and(eq(person.treeId, treeId), inArray(person.id, removedPeople)));
    }
    const personIds = new Map(document.people.map(item => [item.id, `${treeId}:person:${item.id}`]));
    for (const item of changedPeople) {
        const storedPersonId = personIds.get(item.id)!;
        const lifeStatus = item.lifeStatus ?? (isPersonLifeStatus(item.rawData.lifeStatus) ? item.rawData.lifeStatus : undefined);
        const isLiving = lifeStatus === 'unknown' ? null : lifeStatus === 'living' ? true : lifeStatus === 'deceased' ? false
            : item.isLiving ?? (typeof item.rawData.living === 'boolean' ? item.rawData.living : null);
        const customData = { ...item.rawData };
        if (lifeStatus) customData.lifeStatus = lifeStatus;
        if (lifeStatus === 'unknown') delete customData.living;
        else if (isLiving !== null) customData.living = isLiving;
        const values = { externalId: item.externalId ?? null, gender: item.gender, isLiving, notes: item.notes.join("\n"), customData };
        await transaction.insert(person).values({ id: storedPersonId, treeId, ...values })
            .onConflictDoUpdate({ target: person.id, set: values });
        await transaction.delete(personName).where(eq(personName.personId, storedPersonId));
        await transaction.delete(personEvent).where(eq(personEvent.personId, storedPersonId));
        if (item.names.length)
            await transaction.insert(personName).values(item.names.map((name, index) => ({
                id: `${storedPersonId}:name:${index}`, personId: storedPersonId, type: name.type, original: name.original || name.value, given: name.value, sortOrder: index,
            })));
        if (item.events.length)
            await transaction.insert(personEvent).values(item.events.map((event, index) => ({
                id: `${storedPersonId}:event:${index}`, personId: storedPersonId, type: typeof event.type === "string" ? event.type : "DATA", title: typeof event.title === "string" ? event.title : undefined, placeText: typeof event.place === "string" ? event.place : undefined, description: typeof event.notes === "string" ? event.notes : undefined, customData: event, sortOrder: index,
            })));
    }
    if (imagesChanged) {
        const imageIds = new Map(document.images.map(item => [item.id, `${treeId}:image:${item.id}`]));
        const images = document.images.map(item => ({ id: imageIds.get(item.id)!, treeId, storageKind: "inline" as const, url: item.src, mimeType: item.mimeType, title: item.name }));
        if (images.length)
            await transaction.insert(image).values(images);
        const imageLinks = document.images.filter(item => item.personId && personIds.has(item.personId)).map((item, index) => ({ personId: personIds.get(item.personId!)!, imageId: imageIds.get(item.id)!, isPrimary: index === 0, sortOrder: index }));
        if (imageLinks.length)
            await transaction.insert(personImage).values(imageLinks);
    }
    for (const item of changedRelationships) {
        const storedRelationshipId = `${treeId}:relationship:${item.id}`;
        const startDateId = item.startDate ? `${storedRelationshipId}:start` : undefined;
        const endDateId = item.endDate ? `${storedRelationshipId}:end` : undefined;
        const dateRows = [
            startDateId ? { id: startDateId, original: item.startDate! } : undefined,
            endDateId ? { id: endDateId, original: item.endDate! } : undefined,
        ].filter((value): value is {
            id: string;
            original: string;
        } => value !== undefined);
        if (dateRows.length)
            for (const row of dateRows)
                await transaction.insert(dateValue).values(row).onConflictDoUpdate({ target: dateValue.id, set: { original: row.original } });
        await transaction.insert(relationship).values({ id: storedRelationshipId, treeId, type: item.type, subtype: item.subtype, startDateId, endDateId, customData: { ...item.customData, events: item.events, source: item.source } });
        const participants = item.personIds.filter(id => personIds.has(id)).map(id => ({ relationshipId: storedRelationshipId, personId: personIds.get(id)! }));
        const children = item.childIds.filter(id => personIds.has(id)).map(id => ({ relationshipId: storedRelationshipId, childId: personIds.get(id)! }));
        if (participants.length)
            await transaction.insert(relationshipPerson).values(participants);
        if (children.length)
            await transaction.insert(relationshipChild).values(children);
    }
    if (!isDeepStrictEqual(previous?.tree.research, document.tree.research)) {
        // Distinct per-tree rows keep research independently addressable, private
        // and cascade-deletable, alongside the reversible document snapshot.
        await transaction.delete(researchNote).where(eq(researchNote.treeId, treeId));
        await transaction.delete(researchMedia).where(eq(researchMedia.treeId, treeId));
        for (const item of document.tree.research?.notes ?? []) {
            await transaction.insert(researchNote).values({ id: `${treeId}:research-note:${item.id}`, treeId, externalId: item.id,
                title: item.title, text: item.text, parentId: item.parentId, personIds: item.personIds, sources: item.sources });
        }
        for (const item of document.tree.research?.media ?? []) {
            await transaction.insert(researchMedia).values({ id: `${treeId}:research-media:${item.id}`, treeId, externalId: item.id,
                title: item.title, src: item.src, date: item.date, personIds: item.personIds,
                placeName: item.place?.name, latitude: item.place?.lat, longitude: item.place?.lon });
        }
    }
    await removeUnreferencedDates(transaction, oldDateIds);
}
